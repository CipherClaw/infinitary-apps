import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { scratchDir } from "./helpers/scratchDirs";

const outcomes = { success: 0, failure: 42, stall: 124 } as const;
const names = Object.keys(outcomes) as (keyof typeof outcomes)[];

// INF-11501: after a stalled package download, allow one fresh attempt, not an unbounded wait.
it.for(names.flatMap((first) => names.map((second) => [first, second] as const)))(
  "bounds the package command when its first outcome is %s and the next would be %s",
  ([first, second]) => {
    const marker = join(scratchDir("inf-package-attempt-"), "first-attempt");
    const result = spawnSync(
      "bash",
      [
        "scripts/package-check-attempts.sh",
        "0.5s",
        "bash",
        "-c",
        `if [[ -f "$1" ]]; then
           echo 'attempt 2'
           outcome="$3"
         else
           echo 'attempt 1'
           touch "$1"
           outcome="$2"
         fi
         case "$outcome" in
           success) exit 0 ;;
           failure) exit 42 ;;
           stall) exec sleep 2 ;;
         esac`,
        "package-attempt",
        marker,
        first,
        second,
      ],
      { encoding: "utf8", env: hostEnv(), timeout: 4000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.stdout.trim().split("\n")).toEqual(
      first === "success" ? ["attempt 1"] : ["attempt 1", "attempt 2"],
    );
    expect(result.status).toBe(first === "success" ? 0 : outcomes[second]);
  },
);

// Alpha.178's openSUSE Tumbleweed check: download.opensuse.org sent a file
// repo-oss's index named on to a mirror that answered 404, and the retry two
// seconds later met the same mirror. A zypper retry reads openSUSE's files from
// the host that serves them itself.
it("retries a failed zypper call from the host that serves openSUSE's files itself", () => {
  const root = scratchDir("inf-package-attempt-zypper-");
  const bin = join(root, "bin");
  const repos = join(root, "etc", "zypp", "repos.d");
  const service = join(root, "usr", "share", "zypp", "local", "service", "openSUSE", "repo");
  const readings = join(root, "readings");
  mkdirSync(bin);
  mkdirSync(repos, { recursive: true });
  mkdirSync(service, { recursive: true });
  // As opensuse/tumbleweed:latest ships them, and as opensuse/leap:16.0 ships
  // its openSUSE service's index and the repo-oss file the service writes from it.
  const leapOss = (host: string) =>
    `http://${host}/distribution/leap/\${releasever}/repo/oss/$basearch`;
  writeFileSync(
    join(repos, "repo-oss.repo"),
    "[repo-oss]\nname=openSUSE-Tumbleweed-Oss\nenabled=1\nautorefresh=1\nbaseurl=http://download.opensuse.org/tumbleweed/repo/oss/\n",
  );
  writeFileSync(
    join(repos, "repo-openh264.repo"),
    "[repo-openh264]\nname=Open H.264 Codec (openSUSE Tumbleweed)\nenabled=1\nautorefresh=1\nbaseurl=http://codecs.opensuse.org/openh264/openSUSE_Tumbleweed\n",
  );
  writeFileSync(
    join(repos, "openSUSE:repo-oss.repo"),
    `[openSUSE:repo-oss]\nenabled=1\nautorefresh=1\nbaseurl=${leapOss("cdn.opensuse.org")}\ngpgkey=${leapOss("cdn.opensuse.org")}/repodata/repomd.xml.key\nservice=openSUSE\n`,
  );
  writeFileSync(
    join(service, "repoindex.xml"),
    [
      '<repoindex ttl="0"',
      '    disturl="http://cdn.opensuse.org"',
      '    distsub="leap"',
      `    distver="\${releasever}"`,
      '    debugenable="false"',
      '    sourceenable="false">',
      '<repo url="%{disturl}/distribution/leap/%{distver}/repo/oss/$basearch"',
      '    gpgkey="%{disturl}/distribution/leap/%{distver}/repo/oss/$basearch/repodata/repomd.xml.key"',
      '    alias="repo-oss"',
      '    name="%{alias} (%{distver})"',
      '    enabled="true"',
      '    autorefresh="true"/>',
      "</repoindex>",
      "",
    ].join("\n"),
  );
  // A stand-in zypper that notes the addresses each attempt reads, failing
  // the first as zypper does when a repository's metadata cannot be fetched.
  writeFileSync(
    join(bin, "zypper"),
    [
      "#!/bin/bash",
      'echo "attempt" >> "$READINGS"',
      'repos="$PACKAGE_CHECK_ROOT/etc/zypp/repos.d"',
      'grep -h "^baseurl=\\|^gpgkey=" "$repos"/*.repo | LC_ALL=C sort >> "$READINGS"',
      'grep -ho "disturl=.*" "$PACKAGE_CHECK_ROOT"/usr/share/zypp/local/service/*/repo/*.xml >> "$READINGS"',
      '[[ "$(grep -c "^attempt" "$READINGS")" -gt 1 ]] || exit 4',
    ].join("\n"),
    { mode: 0o755 },
  );
  const result = spawnSync(
    "bash",
    ["scripts/package-check-attempts.sh", "5s", "zypper", "--non-interactive", "refresh"],
    {
      encoding: "utf8",
      env: {
        ...hostEnv(),
        PATH: `${bin}:${hostEnv().PATH}`,
        READINGS: readings,
        PACKAGE_CHECK_ROOT: root,
      },
      timeout: 4000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(readFileSync(readings, "utf8").trim().split("\n")).toEqual([
    "attempt",
    `baseurl=${leapOss("cdn.opensuse.org")}`,
    "baseurl=http://codecs.opensuse.org/openh264/openSUSE_Tumbleweed",
    "baseurl=http://download.opensuse.org/tumbleweed/repo/oss/",
    `gpgkey=${leapOss("cdn.opensuse.org")}/repodata/repomd.xml.key`,
    'disturl="http://cdn.opensuse.org"',
    "attempt",
    "baseurl=http://codecs.opensuse.org/openh264/openSUSE_Tumbleweed",
    `baseurl=${leapOss("downloadcontent.opensuse.org")}`,
    "baseurl=http://downloadcontent.opensuse.org/tumbleweed/repo/oss/",
    `gpgkey=${leapOss("downloadcontent.opensuse.org")}/repodata/repomd.xml.key`,
    'disturl="http://downloadcontent.opensuse.org"',
  ]);
  expect(result.status).toBe(0);
  expect(result.stderr).toContain("retrying once from downloadcontent.opensuse.org");
});

// Alpha run 188's Arch ARM64 check: pacman -U ran past its limit on a slow
// Arch Linux ARM mirror, and the retry answered "unable to lock database" at
// once, since the limit's SIGTERM ends pacman with its database lock still
// taken. A pacman retry after the limit takes the lock the ended attempt left.
it("retries a pacman call the limit ended past the database lock it left", () => {
  const root = scratchDir("inf-package-attempt-pacman-");
  const bin = join(root, "bin");
  const lock = join(root, "var", "lib", "pacman", "db.lck");
  const readings = join(root, "readings");
  mkdirSync(bin);
  mkdirSync(join(root, "var", "lib", "pacman"), { recursive: true });
  // A stand-in pacman that takes its database lock as pacman does, refusing
  // when the lock file is already there, and removes it only when it ends on
  // its own: the first attempt stalls, as on a slow mirror, until the limit
  // ends it.
  writeFileSync(
    join(bin, "pacman"),
    [
      "#!/bin/bash",
      'lock="$PACKAGE_CHECK_ROOT/var/lib/pacman/db.lck"',
      'if ! (set -o noclobber; : > "$lock") 2>/dev/null; then',
      '  echo "error: failed to init transaction (unable to lock database)" >&2',
      "  exit 1",
      "fi",
      'echo "attempt" >> "$READINGS"',
      '[[ "$(grep -c "^attempt" "$READINGS")" -gt 1 ]] || exec sleep 5',
      'rm "$lock"',
    ].join("\n"),
    { mode: 0o755 },
  );
  const result = spawnSync(
    "bash",
    [
      "scripts/package-check-attempts.sh",
      "0.5s",
      "pacman",
      "-U",
      "--noconfirm",
      "/tmp/build/infinitary-bin.pkg.tar.zst",
    ],
    {
      encoding: "utf8",
      env: {
        ...hostEnv(),
        PATH: `${bin}:${hostEnv().PATH}`,
        READINGS: readings,
        PACKAGE_CHECK_ROOT: root,
      },
      timeout: 4000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.stderr).not.toContain("unable to lock database");
  expect(readFileSync(readings, "utf8").trim().split("\n")).toEqual(["attempt", "attempt"]);
  expect(result.status).toBe(0);
  expect(existsSync(lock)).toBe(false);
});

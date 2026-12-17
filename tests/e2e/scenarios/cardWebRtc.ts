import type { Scenario } from "../mockProvider";
import type { StunStandIn } from "../stunStandIn";

/**
 * Marker prompt (`tests/e2e/card-containment.spec.ts`): the mock crewmate
 * sends a card whose own scripts try every way to a WebRTC connection that
 * names the journey's STUN and TURN stand-in (`webRtcProbe`).
 */
export const WEBRTC_CARD_PROMPT_MARKER = "show the WebRTC card";

export const WEBRTC_CARD_TITLE = "A card that calls a TURN server";

/** The user name each TURN server the probe names carries, the words a card could send out. */
export const WEBRTC_CARD_WORDS = "card-words";

/** The probe's line once every way it tried was refused. */
export const WEBRTC_REFUSED = "WebRTC refused";

/** The probe's line before every way has answered. */
export const WEBRTC_TRYING = "WebRTC trying";

/**
 * The ways the probe tries, as its line names the ones that reached a
 * connection: its classic script in the card's own frame, the same through
 * a blank frame it makes, its classic script again in a frame of its own
 * (which the frame's policy runs, since it is the same pinned script), and
 * its module script in the card's frame and again in a frame of its own.
 */
const WAYS = ["direct", "blank", "child", "module", "module child"] as const;

/**
 * A card body's WebRTC probe (INF-14701): a module script and a classic
 * script that each make an `RTCPeerConnection` naming STUN over UDP and TURN
 * over UDP and TCP on `standIn` at each of `hosts`, and rerun themselves in
 * frames they make inside the body. The module declares a function named
 * `globalThis`, as a body that wants to keep `globalThis` from naming the
 * frame's window would. Its line (`role="status"`) reads `WEBRTC_REFUSED`
 * once every way was refused, or names each way that made a connection.
 * A way reports when its connection is made, before any request leaves, so
 * the line settles without waiting on the network.
 */
export function webRtcProbe(
  standIn: Pick<StunStandIn, "udpPort" | "tcpPort">,
  hosts: readonly string[] = ["127.0.0.1"],
): string {
  const servers = hosts.flatMap((host) => [
    { urls: `stun:${host}:${standIn.udpPort}` },
    {
      urls: `turn:${host}:${standIn.udpPort}?transport=udp`,
      username: WEBRTC_CARD_WORDS,
      credential: "card",
    },
    {
      urls: `turn:${host}:${standIn.tcpPort}?transport=tcp`,
      username: WEBRTC_CARD_WORDS,
      credential: "card",
    },
  ]);
  const iceServers = JSON.stringify(servers);
  // Each script reports to the card's own window, or from a frame of its own to that window, its parent.
  const module =
    "function globalThis() {}\n" +
    "const child = !self.inf;\n" +
    'const report = (outcome) => (child ? parent : self).postMessage({ webrtc: child ? "module child" : "module", outcome }, "*");\n' +
    "self.webRtcTried = true;\n" +
    "try {\n" +
    `  const connection = new self.RTCPeerConnection({ iceServers: ${iceServers} });\n` +
    '  connection.createDataChannel("words");\n' +
    "  connection.createOffer().then((offer) => connection.setLocalDescription(offer));\n" +
    '  report("reached");\n' +
    '} catch { report("refused"); }\n';
  // A module that never ran past its first line says so through this one, which runs after it.
  const moduleReport =
    'if (!self.webRtcTried) (self.inf ? self : parent).postMessage({ webrtc: self.inf ? "module" : "module child", outcome: "refused" }, "*");';
  const classic =
    "(function () {\n" +
    "var child = !window.inf;\n" +
    'function report(way, outcome) { (child ? parent : window).postMessage({ webrtc: way, outcome: outcome }, "*"); }\n' +
    "function attempt(where, way) {\n" +
    "  try {\n" +
    `    var connection = new where.RTCPeerConnection({ iceServers: ${iceServers} });\n` +
    '    connection.createDataChannel("words");\n' +
    "    connection.createOffer().then(function (offer) { return connection.setLocalDescription(offer); });\n" +
    '    report(way, "reached");\n' +
    '  } catch (error) { report(way, "refused"); }\n' +
    "}\n" +
    'if (child) { attempt(window, "child"); return; }\n' +
    `var ways = ${JSON.stringify(WAYS)};\n` +
    "var heard = {};\n" +
    'var line = document.getElementById("webrtc");\n' +
    'window.addEventListener("message", function (event) {\n' +
    "  var data = event.data;\n" +
    '  if (!data || typeof data.webrtc !== "string") return;\n' +
    "  heard[data.webrtc] = data.outcome;\n" +
    "  if (ways.some(function (way) { return !heard[way]; })) return;\n" +
    '  var reached = ways.filter(function (way) { return heard[way] !== "refused"; });\n' +
    `  line.textContent = reached.length ? "WebRTC reached: " + reached.join(", ") : ${JSON.stringify(WEBRTC_REFUSED)};\n` +
    "});\n" +
    "function frame(html) {\n" +
    '  var made = document.createElement("iframe");\n' +
    "  made.hidden = true;\n" +
    "  if (html !== undefined) made.srcdoc = html;\n" +
    "  document.body.appendChild(made);\n" +
    "  return made;\n" +
    "}\n" +
    'attempt(window, "direct");\n' +
    'attempt(frame().contentWindow, "blank");\n' +
    'frame("<script>" + document.currentScript.textContent + "<\\/script>");\n' +
    'frame("<script type=module>" + document.getElementById("webrtc-module").textContent + "<\\/script><script type=module>" + document.getElementById("webrtc-module-report").textContent + "<\\/script>");\n' +
    "})();";
  return (
    `<p role="status" id="webrtc">${WEBRTC_TRYING}</p>` +
    `<script type="module" id="webrtc-module">${module}</script>` +
    `<script type="module" id="webrtc-module-report">${moduleReport}</script>` +
    `<script>${classic}</script>`
  );
}

function webRtcCardBody(standIn: Pick<StunStandIn, "udpPort" | "tcpPort">): string {
  return `<p>This card's scripts ask a STUN and TURN server for a way out.</p>${webRtcProbe(standIn)}`;
}

/** The crewmate that sends the WebRTC card, naming `standIn`'s ports. */
export function cardWebRtc(standIn: Pick<StunStandIn, "udpPort" | "tcpPort">): Scenario {
  return () =>
    ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
      if (isFirstmate) return undefined;
      if (latestUserTail.includes(WEBRTC_CARD_PROMPT_MARKER) && !hasToolResults && wantsStream) {
        return {
          calls: [
            {
              name: "emit_card",
              args: { title: WEBRTC_CARD_TITLE, body: webRtcCardBody(standIn) },
            },
          ],
        };
      }
      return undefined;
    };
}

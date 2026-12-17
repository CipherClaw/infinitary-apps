import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { INTEGRATION_NAME_MAX, mcpOwnAppReturn } from "@shared/integrations";
import { X_CONSOLE_PAGE, X_MCP_ADDRESS, X_NAME } from "@shared/x";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useCopyCode } from "../accounts/CopyCode";
import { Button, Input } from "../design";
import { addSigningIn, type McpFormWait } from "./McpAddForm";

const RADIO_ROW = { display: "flex", gap: "var(--space-2)", alignItems: "center" } as const;

/** Another X row whose app a new account may sign in with. */
export type XKeptApp = { id: string; name: string };

/**
 * X's guided setup (docs/integrations.md, "X"): the person makes an X app
 * of their own on X's developer console, used only for Infinitary, and
 * pastes its Client ID; a confidential app's secret is optional. Connect
 * adds X's MCP server with that app, which opens X's sign-in in the
 * browser. A second X account may reuse an app another X row already
 * keeps, by that row's id, so its secret never leaves the home.
 */
export function XSetup({
  name: named,
  kept,
  attempts,
  waiting,
  onSigningIn,
  onAdded,
  onCancel,
}: {
  /** The name a card asked for, or none for X's own. */
  name: string | undefined;
  /** X rows whose app a new account may reuse; empty when none is offered. */
  kept: readonly XKeptApp[];
  attempts: boolean;
  /** The sign-in its connect waits on, which takes the place of Connect and Cancel. */
  waiting: ReactNode;
  onSigningIn: (attempt: Omit<McpFormWait, "form"> | null) => void;
  onAdded: (id: string) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const box = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(named || X_NAME);
  // A kept app's row id, or "" for an app pasted here.
  const [reuse, setReuse] = useState(kept[0]?.id ?? "");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [problem, setProblem] = useState("");
  const address = mcpOwnAppReturn();
  const copying = useCopyCode(address, true, { copied: m.integrationsMcpOwnAppCopied() });
  useEffect(() => {
    box.current?.focus();
  }, []);
  const nameTooLong = name.trim().length > INTEGRATION_NAME_MAX;
  const reusing = kept.some((row) => row.id === reuse);
  const ready =
    name.trim() !== "" && !nameTooLong && (reusing || clientId.trim() !== "") && !connecting;

  const connect = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setConnecting(true);
    setProblem("");
    const secret = clientSecret.trim();
    try {
      onAdded(
        await addSigningIn({
          server: { name, runs: X_MCP_ADDRESS },
          app: reusing
            ? { keptFrom: reuse }
            : { clientId: clientId.trim(), ...(secret ? { clientSecret: secret } : {}) },
          attempts,
          onSigningIn,
        }),
      );
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setConnecting(false);
    }
  };

  const appFields = (
    <>
      <div className="fm-forges-field">
        <label htmlFor={`${ids}-id`}>{m.integrationsXSetupClientId()}</label>
        <Input
          mono
          id={`${ids}-id`}
          value={clientId}
          autoComplete="off"
          spellCheck={false}
          aria-required
          disabled={connecting}
          data-integration-x-client-id=""
          onChange={(event) => setClientId(event.target.value)}
        />
      </div>
      <div className="fm-forges-field">
        <label htmlFor={`${ids}-secret`}>{m.integrationsXSetupClientSecret()}</label>
        <Input
          mono
          id={`${ids}-secret`}
          type="password"
          value={clientSecret}
          autoComplete="off"
          spellCheck={false}
          disabled={connecting}
          aria-describedby={`${ids}-secret-hint`}
          data-integration-x-client-secret=""
          onChange={(event) => setClientSecret(event.target.value)}
        />
        <span
          id={`${ids}-secret-hint`}
          style={{ fontSize: "var(--text-sm)", color: "var(--fg-3)" }}
        >
          {m.integrationsXSetupSecretHint()}
        </span>
      </div>
    </>
  );

  const nameField = (
    <div className="fm-forges-field">
      <label htmlFor={`${ids}-name`}>{m.integrationsSlackSetupName()}</label>
      <Input
        id={`${ids}-name`}
        value={name}
        autoComplete="off"
        disabled={connecting}
        aria-invalid={nameTooLong || undefined}
        aria-describedby={nameTooLong ? `${ids}-name-long` : undefined}
        data-integration-x-name=""
        onChange={(event) => setName(event.target.value)}
      />
      {nameTooLong && (
        <span
          id={`${ids}-name-long`}
          style={{ fontSize: "var(--text-sm)", color: "var(--danger)" }}
        >
          {m.integrationsMcpNameTooLong({ max: formatNumber(INTEGRATION_NAME_MAX) })}
        </span>
      )}
    </div>
  );

  return (
    <div className="fm-connect-aside fm-forges-aside">
      <form
        ref={box}
        tabIndex={-1}
        className="fm-integrations-notice"
        data-integration-x-setup=""
        aria-labelledby={`${ids}-title`}
        onSubmit={(event) => void connect(event)}
      >
        <div id={`${ids}-title`} className="fm-integrations-notice-title">
          {m.integrationsXSetupTitle()}
        </div>
        <p className="fm-integrations-notice-lead">{m.integrationsXSetupLead()}</p>
        {kept.length > 0 && (
          <fieldset
            data-integration-x-kept=""
            disabled={connecting}
            style={{
              margin: 0,
              padding: 0,
              border: "none",
              display: "grid",
              gap: "var(--space-1)",
              fontSize: "var(--text-sm)",
              color: "var(--fg-2)",
            }}
          >
            <legend style={{ padding: 0, paddingBottom: "var(--space-1)", fontWeight: 500 }}>
              {m.integrationsXSetupWhichApp()}
            </legend>
            {kept.map((row) => (
              <label key={row.id} style={RADIO_ROW}>
                <input
                  type="radio"
                  name={`${ids}-app`}
                  value={row.id}
                  checked={reuse === row.id}
                  data-integration-x-reuse={row.id}
                  onChange={() => setReuse(row.id)}
                />
                <span>{m.integrationsXSetupReuse({ name: row.name })}</span>
              </label>
            ))}
            <label style={RADIO_ROW}>
              <input
                type="radio"
                name={`${ids}-app`}
                value=""
                checked={!reusing}
                data-integration-x-reuse=""
                onChange={() => setReuse("")}
              />
              <span>{m.integrationsXSetupAnotherApp()}</span>
            </label>
          </fieldset>
        )}
        {reusing && nameField}
        <ol className="fm-integrations-setup-steps">
          {!reusing && (
            <>
              <li>
                <p>{m.integrationsXSetupStepPage()}</p>
                <div className="fm-forges-aside-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    data-integration-x-page=""
                    onClick={() => void window.infinitary.app.openExternal(X_CONSOLE_PAGE)}
                  >
                    {m.integrationsXSetupOpenPage()}
                  </Button>
                </div>
              </li>
              <li>
                <p>{m.integrationsXSetupStepApp()}</p>
                <div>
                  <code className="inf-mono" data-integration-x-return="">
                    {address}
                  </code>
                  <Button
                    variant="secondary"
                    size="sm"
                    pending={copying.state === "copying"}
                    style={{ marginInlineStart: "var(--space-2)" }}
                    onClick={() => void copying.copy()}
                  >
                    {m.integrationsMcpOwnAppCopy()}
                  </Button>
                  {copying.status}
                </div>
              </li>
              <li>
                <p>{m.integrationsXSetupStepCredits()}</p>
              </li>
              <li>
                <p>{m.integrationsXSetupStepCopy()}</p>
                {appFields}
                {nameField}
              </li>
            </>
          )}
          <li>
            <p>{m.integrationsXSetupStepConnect()}</p>
          </li>
        </ol>
        <span role="alert" data-integration-x-problem="" className="fm-integrations-setup-problem">
          {problem}
        </span>
        <p className="fm-integrations-notice-closing">{m.integrationsXSetupStays()}</p>
        <p className="fm-integrations-notice-closing" data-integration-x-rules="">
          {m.integrationsXSetupRules()}
        </p>
        <p className="fm-integrations-notice-closing" data-integration-x-training="">
          {m.integrationsXSetupTraining()}
        </p>
        {waiting || (
          <div className="fm-forges-aside-actions">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              pending={connecting}
              pendingLabel={m.integrationsSlackSetupConnecting()}
              disabled={!ready}
            >
              {m.integrationsSlackSetupConnect()}
            </Button>
            <Button variant="ghost" size="sm" disabled={connecting} onClick={onCancel}>
              {m.integrationsSignInCancel()}
            </Button>
          </div>
        )}
      </form>
    </div>
  );
}

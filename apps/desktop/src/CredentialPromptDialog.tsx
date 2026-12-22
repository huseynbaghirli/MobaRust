import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { KeyRound, X } from "lucide-react";
import { Modal } from "./Modal";

export type CredentialAskSpec = {
  readonly protocol: "SSH" | "RDP";
  readonly target: string;
  readonly profile: string;
  readonly username: string;
  readonly askPassword: boolean;
  readonly reason: string;
};

export type CredentialAnswer = { readonly username: string; readonly password: string; readonly remember: boolean };

type Props = { readonly spec: CredentialAskSpec; readonly onSubmit: (answer: CredentialAnswer) => void; readonly onCancel: () => void };

export function CredentialPromptDialog({ spec, onSubmit, onCancel }: Props) {
  const [username, setUsername] = useState(spec.username);
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const rememberRef = useRef<HTMLInputElement>(null);
  const ready = username.trim().length > 0 && (!spec.askPassword || password.length > 0);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) onSubmit({ username: username.trim(), password, remember });
  };
  // Arrow keys step through the fields too, so Remember is reachable without Tab.
  const stepFromPassword = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || (event.key === "ArrowRight" && event.currentTarget.selectionStart === password.length)) {
      event.preventDefault();
      rememberRef.current?.focus();
    }
  };
  const stepFromRemember = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      event.currentTarget.closest("form")?.querySelector<HTMLInputElement>('input[type="password"], input[data-initial-focus]')?.focus();
    }
  };
  return <Modal label="Sign-in details needed" onClose={onCancel}>
    <form className="connect-failure" onSubmit={submit}>
      <div className="session-editor-heading">
        <div><span className="eyebrow">{spec.protocol} SIGN-IN</span><h2><KeyRound size={17} /> Who should sign in?</h2></div>
        <button type="button" className="icon-button" aria-label="Cancel" onClick={onCancel}><X size={17} /></button>
      </div>
      <dl className="connect-failure-target"><dt>Connecting to</dt><dd>{spec.target}</dd><dt>Session</dt><dd>{spec.profile}</dd></dl>
      <p className="connect-failure-message">{spec.reason}</p>
      <label className="folder-edit-field"><span>Username</span>
        <input data-initial-focus value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      {spec.askPassword && <label className="folder-edit-field"><span>Password</span>
        <input type="password" onKeyDown={stepFromPassword} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" />
      </label>}
      <label className="connect-failure-remember"><input ref={rememberRef} onKeyDown={stepFromRemember} type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
        {spec.askPassword ? "Save the username in this session. The password goes to the native vault, never the session file." : "Save this username in the session"}
      </label>
      <div className="session-editor-footer">
        <span>Next: connect with these details.</span>
        <div>
          <button type="button" className="outline-button" onClick={onCancel}>Cancel</button>
          <button type="submit" className="primary-button" disabled={!ready}>Connect</button>
        </div>
      </div>
    </form>
  </Modal>;
}

import { AlertTriangle, X } from "lucide-react";
import { Modal } from "./Modal";
import { FAILURE_HINTS, FAILURE_TITLES, type ConnectFailureInfo } from "./connect-failure";

type Props = {
  readonly failure: ConnectFailureInfo;
  readonly queued: number;
  readonly onClose: () => void;
  readonly onEdit?: () => void;
  readonly onPassword?: () => void;
};

export function ConnectFailureDialog({ failure, queued, onClose, onEdit, onPassword }: Props) {
  const target = `${failure.username ? `${failure.username}@` : ""}${failure.host}:${failure.port}`;
  const hints = FAILURE_HINTS[failure.kind];
  return <Modal label={FAILURE_TITLES[failure.kind]} onClose={onClose}>
    <section className="connect-failure" role="alertdialog" aria-describedby="connect-failure-message">
      <div className="session-editor-heading">
        <div><span className="eyebrow">SSH CONNECTION</span><h2><AlertTriangle size={17} /> {FAILURE_TITLES[failure.kind]}</h2></div>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={17} /></button>
      </div>
      <dl className="connect-failure-target">
        <dt>Connecting to</dt><dd data-initial-focus tabIndex={-1}>{target}</dd>
        {failure.profile && <><dt>Session</dt><dd>{failure.profile}</dd></>}
        {failure.observedFingerprint && <><dt>Server presented</dt><dd className="mono">{failure.observedFingerprint}</dd></>}
        {failure.expectedFingerprint && <><dt>Saved fingerprint</dt><dd className="mono">{failure.expectedFingerprint}</dd></>}
      </dl>
      <p id="connect-failure-message" className="connect-failure-message">{failure.message}</p>
      {hints.length > 0 && <ul className="connect-failure-hints">{hints.map((hint) => <li key={hint}>{hint}</li>)}</ul>}
      <div className="session-editor-footer">
        <span>{queued > 0 ? `${queued} more failed connection${queued === 1 ? "" : "s"} waiting` : "The connection was not opened."}</span>
        <div>
          {onPassword && <button type="button" className="outline-button" onClick={onPassword}>Sign in with password</button>}
          {onEdit && <button type="button" className="outline-button" onClick={onEdit}>Edit session</button>}
          <button type="button" className="outline-button" onClick={onClose}>{queued > 0 ? "Next" : "Close"}</button>
        </div>
      </div>
    </section>
  </Modal>;
}

type ErrorProps = { readonly message: string; readonly onClose: () => void; readonly actionLabel?: string; readonly onAction?: () => void };

/** Any other error: centered, with the message and what to do next, instead of a corner strip. */
export function ErrorDialog({ message, onClose, actionLabel, onAction }: ErrorProps) {
  return <Modal label="Something went wrong" onClose={onClose}>
    <section className="connect-failure" role="alertdialog" aria-describedby="error-dialog-message">
      <div className="session-editor-heading">
        <div><span className="eyebrow">ATTENTION</span><h2><AlertTriangle size={17} /> Something went wrong</h2></div>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={17} /></button>
      </div>
      <p id="error-dialog-message" className="connect-failure-message" data-initial-focus tabIndex={-1}>{message}</p>
      <div className="session-editor-footer">
        <span />
        <div>
          {onAction && actionLabel && <button type="button" className="outline-button" onClick={onAction}>{actionLabel}</button>}
          <button type="button" className="primary-button" onClick={onClose}>OK</button>
        </div>
      </div>
    </section>
  </Modal>;
}

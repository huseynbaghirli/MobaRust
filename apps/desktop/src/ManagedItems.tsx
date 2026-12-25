import { useState } from "react";
import { onEnter } from "./keys";

export type ManagedItem = { credentialId: string; name: string; username: string | null; folder: string | null; shared?: boolean };

const PAGE = 50;

/** The logins of one password manager. Passwords are not part of the list. */
export function ManagedItems({ manager, items, onPick }: { manager: string; items: ManagedItem[]; onPick?: (item: ManagedItem) => void }) {
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const found = items.filter(({ name, username, folder }) => `${folder ?? ""} ${name} ${username ?? ""}`.toLowerCase().includes(wanted));

  return <>
    <input type="search" aria-label={`Search ${manager}`} placeholder="Search by name, user or folder" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onEnter()} />
    {found.length === 0 ? <p>{items.length ? "Nothing matches." : "There are no logins here."}</p> : <ul>{found.slice(0, PAGE).map((item) => <li key={item.credentialId}>
      <div><strong>{item.name}</strong><small>{[item.username, item.folder, item.shared && "Shared"].filter(Boolean).join(" · ")}</small></div>
      {onPick && <button type="button" className="outline-button" onClick={() => onPick(item)}>Use</button>}
    </li>)}</ul>}
    {found.length > PAGE && <p>{found.length - PAGE} more. Search to narrow the list.</p>}
  </>;
}

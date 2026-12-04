import { list } from "#/lib/words";
import type { Story } from "#/model";

/** A fact's name inside a sentence: lower case, unless it is a proper name. */
const inSentence = (fact: string) => (/^Social Security/.test(fact) ? fact : fact[0].toLowerCase() + fact.slice(1));

/**
 * Who knows what, once step `at` has happened. With `fresh`, what that step changed is marked. `id` names the heading
 * and the line saying which step the table stands at.
 */
export function Ledger({
  story,
  at,
  fresh,
  when,
  id = "ledger",
  className = "ledger",
}: {
  story: Story;
  at: number;
  fresh: boolean;
  when: string;
  id?: string;
  className?: string;
}) {
  const now = story.steps[at].knows,
    before = at > 0 ? story.steps[at - 1].knows : {};
  // a party the story's messages never reach has no row
  const parties = story.parties.filter((p) => p.id in story.steps[0].knows);
  const cell = (party: string, fact: string) => {
    const knows = (now[party] ?? []).includes(fact),
      changed = fresh && knows && !(before[party] ?? []).includes(fact);
    return (
      <td key={`${party} ${fact}`} className={`${knows ? "yes" : "no"}${changed ? " changed" : ""}`}>
        {/* What is not known is left empty to the eye, and said to a screen reader: the few cells that fill in are the story. */}
        {knows ? "Knows" : <span className="unseen">Doesn't know</span>}
      </td>
    );
  };
  return (
    <aside className={className} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>Who knows what</h2>
      <p className="meta" id={`${id}-when`}>
        {when}
      </p>
      {parties.length ? <p className="meta ledger-key">An empty cell means the party doesn't know that.</p> : null}
      {parties.length ? null : <p className="ledger-none">No one learns anything new in this story.</p>}
      <div className="table-wrap ledger-table" hidden={!parties.length}>
        <table>
          {parties.length > 2 ? (
            <>
              <thead>
                <tr>
                  <th />
                  {story.facts.map((fact) => (
                    <th key={fact}>{fact}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {parties.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">{p.name}</th>
                    {story.facts.map((fact) => cell(p.id, fact))}
                  </tr>
                ))}
              </tbody>
            </>
          ) : (
            // with one or two parties the table reads better turned: a row for each fact
            <>
              <thead>
                <tr>
                  <th />
                  {parties.map((p) => (
                    <th key={p.id}>{p.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {story.facts.map((fact) => (
                  <tr key={fact}>
                    <th scope="row">{fact}</th>
                    {parties.map((p) => cell(p.id, fact))}
                  </tr>
                ))}
              </tbody>
            </>
          )}
        </table>
      </div>
      <ul className="ledger-list">
        {parties.map((p) => {
          const facts = now[p.id] ?? [];
          return (
            <li key={p.id} className={fresh && facts.length !== (before[p.id] ?? []).length ? "changed" : undefined}>
              <b>{p.name}</b>{" "}
              <span>{facts.length ? `knows ${list(facts.map(inSentence))}.` : "knows none of these."}</span>
            </li>
          );
        })}
      </ul>
      {story.ledgerNotes.map((note) => (
        <p key={note} className="meta">
          {note}
        </p>
      ))}
    </aside>
  );
}

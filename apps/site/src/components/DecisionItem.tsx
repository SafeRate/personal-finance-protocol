import type { ReactNode } from "react";
import { Says } from "#/components/Says";
import { SiteLink } from "#/components/SiteLink";
import { DECISIONS, dollars } from "#/lib/words";
import type { Decision } from "#/model";

/** A field's name, leading to its entry in the field dictionary: what it means and where its value comes from. */
const FieldName = ({ name }: { name: string }) => (
  <SiteLink className="field-name" href={`/fields/#${name}`}>
    <code>{name}</code>
  </SiteLink>
);

/** A value as the screen used it. An amount in cents is also given in dollars. */
function Value({ field, value }: { field: string; value: unknown }) {
  return typeof value === "number" && /Cents$/.test(field) ? (
    <>
      <code>{value}</code> <span className="plain">{dollars(value)}</span>
    </>
  ) : (
    <code>{JSON.stringify(value)}</code>
  );
}

/** What the screen led with for a product: what blocked it, or what it still needs, or anything else it raised. Each line once. */
const reasons = (item: Pick<Decision, "decision" | "messages">) => {
  const blocking = item.messages.filter((m) => m.severity === "blocking"),
    needs = item.messages.filter((m) => m.code === "eligibility.needs_field");
  return [
    ...new Set(
      (blocking.length ? blocking : item.decision === "needs_info" ? needs : item.messages).map((m) => m.content),
    ),
  ];
};

/** What a screen said about one product: the decision, its reasons, and its working. `show` names fields set out under the reasons. */
export function DecisionItem({ item, show = [] }: { item: Omit<Decision, "productId">; show?: string[] }): ReactNode {
  const why = reasons(item),
    given = item.used.filter((u) => u.value !== undefined),
    missing = item.used.filter((u) => u.value === undefined);
  return (
    <li className="decision">
      <p className="dhead">
        <b>{item.name}</b>{" "}
        <span className={`dlabel ${item.decision}`}>{DECISIONS[item.decision] ?? item.decision}</span>
      </p>
      {why.length ? (
        <ul className="reasons">
          {why.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className="reasons">The screen raised nothing.</p>
      )}
      {show.flatMap((field) => {
        const used = item.used.find((u) => u.field === field);
        return used?.value === undefined
          ? []
          : [
              <p key={field} className="used-one">
                <FieldName name={used.field} /> is <Value field={used.field} value={used.value} />, from{" "}
                <code>{used.from}</code>
              </p>,
            ];
      })}
      <details>
        <summary>
          <Says shut="Show the working" open="Hide the working" />
        </summary>
        <h4>Everything the screen said</h4>
        {item.messages.length ? (
          <ul className="said-all">
            {item.messages.map((m, i) => (
              <li key={i}>
                {m.content} <code>{m.code}</code>
                {m.path ? (
                  <>
                    {" "}
                    <code>{m.path}</code>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p>Nothing.</p>
        )}
        <h4>Values used</h4>
        <div className="table-wrap">
          <table className="used">
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
                <th>Where it came from</th>
              </tr>
            </thead>
            <tbody>
              {given.map((u) => (
                <tr key={u.field}>
                  <td>
                    <FieldName name={u.field} />
                  </td>
                  <td>
                    <Value field={u.field} value={u.value} />
                  </td>
                  <td>
                    <code>{u.from}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {missing.length ? (
          <p className="meta">
            Looked for and not given:{" "}
            {missing.map((u, i) => (
              <span key={u.field}>
                {i ? ", " : ""}
                <FieldName name={u.field} />
              </span>
            ))}
            .
          </p>
        ) : null}
      </details>
    </li>
  );
}

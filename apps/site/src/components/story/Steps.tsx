import { Fragment, type ReactNode } from "react";
import { DecisionItem } from "#/components/DecisionItem";
import { Json, JsonExcerpt } from "#/components/Json";
import { Says } from "#/components/Says";
import { SiteLink } from "#/components/SiteLink";
import { dollars, percent } from "#/lib/words";
import type {
  Channel,
  CompareLine,
  Comparison,
  Decisions,
  Grid,
  Mark,
  Party,
  Say,
  Story,
  StoryMessage,
  StoryWhatIf,
} from "#/model";

const MARKS: Record<Mark, string> = {
  anonymous: "Anonymous",
  signed: "Signed",
  needs_person: "Needs the person",
  consent: "Consent",
  draft: "Draft",
  refused: "Refused",
};
const CHANNELS: Record<Channel, string> = {
  api: "API",
  webhook: "Webhook",
  email: "Email",
  sms: "Text",
  portal: "Portal",
  router: "Inside the router",
  device: "On the person's device",
  poppy: "Over Poppy",
  local: "Worked out by the agent",
};
const ANSWERED_BY: Record<string, string> = {
  pricing_engine: "Pricing engine",
  portal: "Portal",
  email: "Email",
  api: "API",
};
const OUTCOMES: Record<StoryWhatIf["outcome"], string> = {
  refused: "Refused",
  held: "Handed to the person",
  invalid: "Not valid",
};

/** What a step needs from its story: its parties, the specification's headings, and whether to date each message. */
export type Around = {
  party: (id: string) => Party;
  spec: Story["spec"];
  dated: boolean;
  notice: string;
  developer: boolean;
};

const SpecLink = ({ anchor, spec }: { anchor: string; spec: Story["spec"] }) => (
  <SiteLink href={`/spec/#${anchor}`}>Specification: {spec[anchor]}</SiteLink>
);
const Block = ({ text, mark }: { text: string; mark?: string }) => (
  <pre>
    <code>
      <Json text={text} mark={mark} />
    </code>
  </pre>
);
/** What was sent and what came back, in full. */
function Sent({
  rest,
  headers,
  body,
  mark,
  result,
  httpStatus,
}: {
  rest?: string;
  headers?: Record<string, string>;
  body: string;
  mark?: string;
  result?: string;
  httpStatus?: number;
}) {
  return (
    <>
      {rest ? (
        <>
          <h4>Request</h4>
          <pre>
            <code>{rest}</code>
          </pre>
        </>
      ) : null}
      {headers ? (
        <>
          <h4>Headers</h4>
          <pre>
            <code>
              {Object.entries(headers)
                .map(([k, v]) => `${k}: ${v}`)
                .join("\n")}
            </code>
          </pre>
        </>
      ) : null}
      <h4>Body</h4>
      <Block text={body} mark={mark} />
      {result !== undefined ? (
        <>
          <h4>Answer{httpStatus ? `: HTTP ${httpStatus}` : ""}</h4>
          <Block text={result} />
        </>
      ) : null}
    </>
  );
}

/** A line of the conversation. */
/**
 * Beside the conversation in the Developer view, on a wide screen, in place of the ledger: the message of the step
 * being read, as it went over the wire and as it was answered. At a step that sends nothing it is the latest message
 * before it, and says which. `place` and `pos` count steps as the stepper does.
 */
export function WirePanel({
  wire,
  pos,
  count,
  party,
}: {
  wire?: { step: StoryMessage; place: number };
  pos: number;
  count: number;
  party: Around["party"];
}) {
  return (
    <aside className="wire" aria-labelledby="wire-title">
      <h2 id="wire-title">On the wire</h2>
      {wire ? (
        <>
          <p className="meta">
            {wire.place === pos
              ? `At step ${pos + 1} of ${count}`
              : `Nothing is sent at step ${pos + 1}. The last message, at step ${wire.place + 1}:`}
          </p>
          <h3>{wire.step.title}</h3>
          <p className="meta">
            {/* a message that stays inside one party is named by where it stays: "Inside the router" */}
            {wire.step.from === wire.step.to
              ? CHANNELS[wire.step.channel]
              : `${party(wire.step.from).name} to ${party(wire.step.to).name}, by ${CHANNELS[wire.step.channel]}`}
            {wire.step.operation ? (
              <>
                , <code>{wire.step.operation}</code>
              </>
            ) : null}
          </p>
          <Sent
            rest={wire.step.rest}
            headers={wire.step.headers}
            body={wire.step.body}
            mark={wire.step.highlight}
            result={wire.step.result}
            httpStatus={wire.step.httpStatus}
          />
        </>
      ) : (
        <p className="meta">Nothing has been sent yet. The first message shows here when the story reaches it.</p>
      )}
    </aside>
  );
}

export const Turn = ({ step, party }: { step: Say; party: Around["party"] }) => (
  <>
    <p className="speaker">{party(step.from).name}</p>
    <p className="said">{step.text}</p>
  </>
);

/** What would have happened had something else been sent: the question, how it ended, and the reference code's reasons. */
const WhatIf = ({ whatIf }: { whatIf: StoryWhatIf }) => (
  <details className="whatif">
    <summary>{whatIf.question}</summary>
    <p className="outcome">
      <span className={whatIf.outcome === "held" ? "tmark" : "tmark refused"}>{OUTCOMES[whatIf.outcome]}</span>{" "}
      <span className="meta">The reference code said:</span>
    </p>
    <ul className="reasons">
      {whatIf.said.map((said, i) => (
        <li key={i}>
          {said.content}
          {said.code ? (
            <>
              {" "}
              <code>{said.code}</code>
            </>
          ) : null}
        </li>
      ))}
    </ul>
    {whatIf.note ? <p className="note">{whatIf.note}</p> : null}
    <details>
      <summary>
        <Says shut="Show what was sent" open="Hide what was sent" />
      </summary>
      <Sent rest={whatIf.rest} body={whatIf.body} result={whatIf.result} httpStatus={whatIf.httpStatus} />
    </details>
  </details>
);

/** A message: how it traveled, what it carried, what it changed in the ledger, and what else could have been sent. */
/**
 * What a message says was signed, in words, from what was recorded: the request (an HTTP message signature), the
 * delivery (a webhook's signature), the record it carries (a signature inside it, which the "signed" mark records), or
 * nothing. The record's signature links to the section of the specification the mark names.
 */
function Signed({ step }: { step: StoryMessage }) {
  const mark = step.marks.indexOf("signed"),
    carried = mark < 0 ? null : <SiteLink href={`/spec/#${step.markSections[mark]}`}>the record inside</SiteLink>;
  const outer = step.headers?.signature ? "The request" : step.headers?.["webhook-signature"] ? "The delivery" : "";
  if (outer && carried)
    return (
      <>
        {outer}, and {carried}
      </>
    );
  if (outer) return <>{outer}</>;
  if (carried) return <SiteLink href={`/spec/#${step.markSections[mark]}`}>The record inside</SiteLink>;
  return <>No</>;
}

export function MessageCard({ step, around }: { step: StoryMessage; around: Around }) {
  const { party } = around,
    inside = step.from === step.to,
    failed = step.delivered === false;
  // the marks under the title, but "Signed", which the header says
  const marks = step.marks
    .map((mark, i) => ({ mark, section: step.markSections[i] }))
    .filter((m) => m.mark !== "signed");
  return (
    <article className={failed ? "card undelivered" : "card"}>
      {/* the same header on every message: who sent it, to whom, how it traveled, what was signed and when */}
      <div className="mhead">
        <dl>
          <div>
            <dt>From</dt>
            <dd>{party(step.from).name}</dd>
          </div>
          {inside ? null : (
            <div>
              <dt>To</dt>
              <dd>{party(step.to).name}</dd>
            </div>
          )}
          <div>
            <dt>Carried by</dt>
            <dd>
              {CHANNELS[step.channel]}
              {step.operation ? (
                <>
                  , <code>{step.operation}</code>
                </>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Signed</dt>
            <dd>
              <Signed step={step} />
            </dd>
          </div>
          <div>
            <dt>When</dt>
            <dd>
              <time dateTime={step.at}>
                {around.dated ? `${step.at.slice(0, 10)} ` : ""}
                {step.at.slice(11, 16)} UTC
              </time>
            </dd>
          </div>
        </dl>
      </div>
      <h3>{step.title}</h3>
      {marks.length || failed ? (
        <p className="marks">
          {marks.map(({ mark, section }, i) => (
            <Fragment key={mark}>
              {i ? " " : ""}
              <SiteLink className={`tmark ${mark}`} href={`/spec/#${section}`}>
                {MARKS[mark]}
              </SiteLink>
            </Fragment>
          ))}
          {failed ? (
            <>
              {marks.length ? " " : ""}
              <span className="tmark refused">Not delivered: HTTP {step.httpStatus}</span>
            </>
          ) : null}
        </p>
      ) : null}
      {step.intro.map((id) => {
        const p = party(id);
        return (
          <p key={id} className="intro">
            <b>{(p.legalName ?? p.name).replace(/\.$/, "")}.</b> {p.role.replace(/\.?$/, ".")}
            {p.nmlsId ? ` NMLS ${p.nmlsId}.` : ""}
          </p>
        );
      })}
      <pre>
        <code>
          <JsonExcerpt text={step.body} mark={step.highlight} />
        </code>
      </pre>
      {step.note ? <p className="note">{step.note}</p> : null}
      {step.learned.map((line) => (
        <p key={line} className="learned">
          {line}
        </p>
      ))}
      <details open={around.developer}>
        <summary>
          <Says shut="Show the full message" open="Hide the full message" />
        </summary>
        <Sent
          rest={step.rest}
          headers={step.headers}
          body={step.body}
          mark={step.highlight}
          result={step.result}
          httpStatus={step.httpStatus}
        />
      </details>
      {step.whatIfs.length ? (
        <div className="whatifs">
          <h4>What if</h4>
          {step.whatIfs.map((whatIf) => (
            <WhatIf key={whatIf.question} whatIf={whatIf} />
          ))}
        </div>
      ) : null}
      <p className="links">
        <SpecLink anchor={step.spec} spec={around.spec} />
      </p>
    </article>
  );
}

/** Quotes side by side, in the order the router returned them. */
export const GridCard = ({ step, notice }: { step: Grid; notice: string }) => (
  <article className="card">
    <h3>{step.title}</h3>
    <div className="table-wrap">
      <table className="quotes">
        <thead>
          <tr>
            <th>Lender</th>
            <th className="num">Rate</th>
            <th className="num">APR</th>
            <th className="num">Points</th>
            <th className="num">Monthly payment</th>
          </tr>
        </thead>
        <tbody>
          {step.rows.map((row, i) => (
            // a lender can answer with more than one option, so a row is known by its place
            <Fragment key={i}>
              <tr className={row.assumption ? "has-note" : undefined}>
                <td className="lender">
                  {row.name}
                  <span className="via">By {(ANSWERED_BY[row.channel] ?? row.channel).toLowerCase()}</span>
                </td>
                <td className="num" data-label="Rate">
                  {percent(row.noteRate)}
                </td>
                <td className="num" data-label="APR">
                  {percent(row.apr)}
                </td>
                <td className="num" data-label="Points">
                  {row.points}
                </td>
                <td className="num" data-label="Monthly payment">
                  {dollars(row.paymentCents, true)}
                </td>
              </tr>
              {row.assumption ? (
                <tr className="rownote">
                  <td colSpan={5}>{row.assumption}</td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
    <p className="meta">
      Monthly payment is principal and interest only, computed from each rate, the {dollars(step.amountCents)} loan and
      its {step.termMonths}-month term. It leaves out taxes and insurance. Rows are in the order the router returns
      them. {notice}
    </p>
  </article>
);

/** What a screen said about each product. */
export const DecisionsCard = ({ step, spec }: { step: Decisions; spec: Story["spec"] }) => (
  <article className="card">
    <h3>{step.title}</h3>
    <ul className="dlist">
      {step.items.map((item) => (
        <DecisionItem key={item.productId} item={item} show={step.show} />
      ))}
    </ul>
    {step.note ? <p className="meta">{step.note}</p> : null}
    <p className="links">
      <SpecLink anchor="5-screening-and-explanations" spec={spec} />
    </p>
  </article>
);

const isRate = (line: CompareLine) => /^(noteRate|apr)$/.test(line.key);
const figure = (line: CompareLine, v: number): ReactNode =>
  isRate(line) ? percent(v) : dollars(v, !Number.isInteger(v / 100));
/** A difference in words: how much lower or higher the answer is. */
const differs = (line: CompareLine) =>
  line.delta === 0
    ? "Same"
    : `${isRate(line) ? `${Math.abs(line.delta).toFixed(3)} points` : dollars(Math.abs(line.delta), !Number.isInteger(line.delta / 100))} ${line.delta < 0 ? "lower" : "higher"}`;

/** Two Loan Estimates, line by line, as the reference code compares them. */
export function ComparisonCard({ step, around }: { step: Comparison; around: Around }) {
  const offered = around.party(step.offeredBy).name,
    answer = around.party(step.answeredBy).name;
  return (
    <article className="card">
      <h3>{step.title}</h3>
      <p className="verdict">{step.summary}</p>
      {step.differences.length ? (
        <ul className="reasons">
          {step.differences.map((difference) => (
            <li key={difference}>{difference}</li>
          ))}
        </ul>
      ) : null}
      <div className="table-wrap">
        <table className="compare">
          <thead>
            <tr>
              <th>Line</th>
              <th className="num">{offered}</th>
              <th className="num">{answer}</th>
              <th className="num">Difference</th>
            </tr>
          </thead>
          <tbody>
            {step.lines.map((line) => (
              <tr key={line.key} className={/^[DIJ]$/.test(line.key) ? "total" : undefined}>
                <th scope="row">
                  {line.label}
                  {line.lenderControlled ? null : <span className="via">Mostly not the lender's doing</span>}
                </th>
                <td className="num" data-label={offered}>
                  {figure(line, line.offered)}
                </td>
                <td className="num" data-label={answer}>
                  {figure(line, line.answer)}
                </td>
                <td className="num" data-label="Difference">
                  <span>
                    {differs(line)}
                    {line.better === "same" ? null : (
                      <span className="via">{line.better === "answer" ? "Better" : "Worse"}</span>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="meta">
        The line under the title is the comparison's own summary. Each difference is {answer} against {offered}, and
        "Better" or "Worse" is the comparison's own word for it. Lower is better on every line except lender credits.
        Taxes, prepaids and escrow mostly depend on the closing date and the property. {around.notice}
      </p>
      {step.note ? <p className="note">{step.note}</p> : null}
      <p className="links">
        <SpecLink anchor="offers-to-beat" spec={around.spec} />
      </p>
    </article>
  );
}

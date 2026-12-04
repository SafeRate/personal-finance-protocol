import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { DecisionItem } from "#/components/DecisionItem";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import type { Decision, Explorer } from "#/model";
import { getExplorer } from "#/server/content.functions";

// The eligibility explorer: the protocol's own screening code, run in the reader's browser on a loan they describe,
// against four products and the limit tables from the conformance suite. Nothing the reader enters leaves the page.
export const Route = createFileRoute("/demos/explorer")({
  loader: () => getExplorer(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: ExplorerPage,
});

type Screen = typeof import("../../../../../src/engine/evaluate").screenFinancingProduct;
type Loan = {
  price: string;
  amount: string;
  score: string;
  income: string;
  appraised: string;
  purpose: string;
  occupancy: string;
};
const START: Loan = {
  price: "500000",
  amount: "400000",
  score: "742",
  income: "",
  appraised: "",
  purpose: "purchase",
  occupancy: "primary",
};

/** A dollar amount typed by the reader, as integer cents. Empty is "not given". */
function cents(raw: string): number | undefined | "bad" {
  if (raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : "bad";
}

/** The scenario the reader described, or what is wrong with what they entered. */
function scenario(loan: Loan, base: Explorer["scenario"]): { scenario?: Record<string, unknown>; problem?: string } {
  const price = cents(loan.price),
    amount = cents(loan.amount),
    income = cents(loan.income),
    appraised = cents(loan.appraised),
    score = Number(loan.score);
  if (price === undefined || price === "bad") return { problem: "Enter the purchase price in dollars." };
  if (amount === undefined || amount === "bad") return { problem: "Enter the loan amount in dollars." };
  if (!Number.isInteger(score) || score < 300 || score > 850)
    return { problem: "Enter a credit score from 300 to 850." };
  if (income === "bad") return { problem: "Enter the income in dollars, or leave it empty." };
  if (appraised === "bad") return { problem: "Enter the appraised value in dollars, or leave it empty." };
  const collateral = (base.collateral as Record<string, unknown>[])[0];
  return {
    scenario: {
      ...base,
      purpose: loan.purpose,
      occupancy: loan.occupancy,
      amountCents: amount,
      creditScore: { ...(base.creditScore as object), score },
      ...(income === undefined ? {} : { annualIncomeCents: income }),
      collateral: [
        {
          ...collateral,
          purchasePriceCents: price,
          estimatedValueCents: price,
          ...(appraised === undefined ? {} : { appraisedValueCents: appraised }),
        },
      ],
    },
  };
}

type Screened = {
  id: string;
  name: string;
  decision: Decision["decision"];
  messages: Decision["messages"];
  used: Decision["used"];
};

/** Every product screened against the loan, or what is wrong with what the reader entered. */
function screenAll(loan: Loan, data: Explorer, screen: Screen): { results?: Screened[]; problem?: string } {
  const { scenario: s, problem } = scenario(loan, data.scenario);
  if (!s) return { problem };
  return {
    results: (data.products as { id: string; programName: string }[]).map((product) => {
      const e = screen(product as never, {
        scenario: s as never,
        asOf: s.asOf as string,
        limits: data.limits as never,
      });
      return {
        id: product.id,
        name: product.programName,
        decision: e.decision as Decision["decision"],
        messages: e.messages,
        used: e.fieldsUsed as Decision["used"],
      };
    }),
  };
}

/**
 * The figures the screen worked out from the loan, as the engine reports them in what it used: loan-to-value, the
 * combined loan-to-value and where the amount falls against the county's limits. Debt-to-income is given by the example
 * scenario, not worked out, and says so. Each names its field in the dictionary.
 */
const FIGURES: { field: string; label: string; set?: boolean }[] = [
  { field: "ltv", label: "Loan-to-value" },
  { field: "cltv", label: "Combined loan-to-value" },
  { field: "loanLimitClass", label: "Loan size against the county's limits" },
  { field: "dti", label: "Debt-to-income", set: true },
];
function figuresOf(results: Screened[]) {
  const found = new Map<string, Decision["used"][number]>();
  for (const r of results)
    for (const u of r.used) if (u.value !== null && u.value !== undefined && !found.has(u.field)) found.set(u.field, u);
  return FIGURES.flatMap((f) => {
    const u = found.get(f.field);
    if (!u) return [];
    const value = typeof u.value === "number" ? `${u.value}%` : String(u.value).replace(/_/g, " ");
    return [{ ...f, value, derived: String(u.from).startsWith("derived") }];
  });
}

function Figures({ results }: { results: Screened[] }) {
  const figures = figuresOf(results);
  if (!figures.length) return null;
  return (
    <dl className="x-figures">
      {figures.map((f) => (
        <div key={f.field}>
          <dt>
            <a className="field-name" href={`/fields/#${f.field}`}>
              {f.label}
            </a>
          </dt>
          <dd>
            {f.value}
            {f.set ? <span> set by the example</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const DECIDED: Record<Decision["decision"], string> = {
  eligible: "eligible",
  ineligible: "not eligible",
  needs_info: "needing information",
};
/** How the four products came out, in a line: "1 eligible, 2 not eligible, 1 needing information". */
const counted = (results: Screened[]) =>
  (["eligible", "ineligible", "needs_info"] as const)
    .map((d) => [results.filter((r) => r.decision === d).length, DECIDED[d]] as const)
    .filter(([n]) => n)
    .map(([n, words]) => `${n} ${words}`)
    .join(", ");

function Results({ results }: { results: Screened[] }) {
  return (
    <>
      <Figures results={results} />
      <ul className="dlist">
        {results.map((r) => (
          <DecisionItem key={r.id} item={{ name: r.name, decision: r.decision, messages: r.messages, used: r.used }} />
        ))}
      </ul>
    </>
  );
}

function ExplorerPage() {
  const data = Route.useLoaderData();
  const shell = getRouteApi("__root__").useLoaderData();
  const [loan, setLoan] = useState(START);
  // the screening code is fetched once the page is in a browser: it is the engine itself, and no other page needs it
  const [screen, setScreen] = useState<Screen>();
  useEffect(() => {
    // Zod speeds its checks up by compiling code where it may. The site's security policy refuses that, and Zod works
    // without it, so it is told not to try: an attempt would be reported as a breach of the policy. It is told before
    // the engine loads, because the engine checks its own tables as it loads.
    void import("zod")
      .then(({ z }) => z.config({ jitless: true }))
      .then(() => import("../../../../../src/engine/evaluate"))
      .then((engine) => setScreen(() => engine.screenFinancingProduct));
  }, []);
  const screened = useMemo(() => (screen ? screenAll(loan, data, screen) : undefined), [loan, data, screen]);
  const ltv = screened?.results ? figuresOf(screened.results).find((f) => f.field === "ltv") : undefined;
  const field = (name: keyof Loan) => ({
    id: `x-${name}`,
    value: loan[name],
    onChange: (e: { target: { value: string } }) => setLoan({ ...loan, [name]: e.target.value }),
  });
  const dollarsIn = { type: "number", inputMode: "numeric", min: 0, step: 1000 } as const;
  return (
    <main id="main" className="wrap demo">
      <header className="demo-head">
        <p className="eyebrow">
          <SiteLink href="/demos/">Demos</SiteLink>
        </p>
        <h1>Eligibility explorer</h1>
        <p className="lede">{data.description}</p>
        <p className="notice">{shell.notice}</p>
        <p className="meta">
          This page runs the protocol's screening code in your browser. Nothing you enter leaves the page. Schema{" "}
          {shell.schemaVersion}.
        </p>
      </header>
      <div className="demo-body explorer">
        <section aria-labelledby="loan-h">
          <h2 id="loan-h">The loan</h2>
          <div className="x-fields">
            <label htmlFor="x-price">Purchase price, in dollars</label>
            <input {...field("price")} {...dollarsIn} />
            <label htmlFor="x-amount">Loan amount, in dollars</label>
            <input {...field("amount")} {...dollarsIn} aria-describedby="x-ltv" />
            <p className="x-derived" id="x-ltv" aria-live="polite">
              {ltv ? `Loan-to-value: ${ltv.value}` : null}
            </p>
            <label htmlFor="x-score">Credit score</label>
            <input {...field("score")} type="number" inputMode="numeric" min={300} max={850} step={1} />
            <label htmlFor="x-income">Income a year, in dollars. Leave empty to see what the screen asks for</label>
            <input {...field("income")} {...dollarsIn} />
            <label htmlFor="x-appraised">Appraised value, in dollars. Leave empty if there is no appraisal yet</label>
            <input {...field("appraised")} {...dollarsIn} />
            <label htmlFor="x-purpose">Purpose</label>
            <select {...field("purpose")}>
              <option value="purchase">Buying a home</option>
              <option value="rate_term_refi">Refinancing</option>
              <option value="cash_out_refi">Refinancing and taking cash out</option>
            </select>
            <label htmlFor="x-occupancy">Occupancy</label>
            <select {...field("occupancy")}>
              <option value="primary">Living in it</option>
              <option value="second_home">A second home</option>
              <option value="investment">An investment</option>
            </select>
          </div>
          {screened?.results ? (
            <p className="x-count">
              {counted(screened.results)}. <a href="#out-h">See what the screen says</a>
            </p>
          ) : null}
          <p className="meta">
            The state is Illinois and the county is 17031, because the example tables cover only that county. The county
            limit and the median income in those tables are examples. They are not the real figures.
          </p>
        </section>
        <section aria-labelledby="out-h">
          <h2 id="out-h">What the screen says</h2>
          <div id="x-out" aria-live="polite">
            {screened ? (
              screened.results ? (
                <Results results={screened.results} />
              ) : (
                <p className="x-problem">{screened.problem}</p>
              )
            ) : (
              <p>
                This page needs JavaScript, because it runs the screening code in your browser.{" "}
                <SiteLink href="/demos/why-not-this-loan/">The recorded story</SiteLink> shows the same screen without
                it.
              </p>
            )}
          </div>
          <p className="links">
            <SiteLink href="/spec/#5-screening-and-explanations">Specification: {data.specText}</SiteLink>
          </p>
        </section>
      </div>
    </main>
  );
}

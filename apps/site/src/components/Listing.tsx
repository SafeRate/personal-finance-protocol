import { useEffect, useState } from "react";
import {
  capNames,
  getJson,
  getPublishers,
  listedDomain,
  type Publisher,
  RegistryError,
  roleNames,
} from "#/lib/registry";

// One domain's listing, read live from the registry in the reader's browser: what its operator checked, and what the
// publisher's own signed profile says it takes and where a person goes. A "Runs on PFP" badge links here.

type Accepts = { requestType: string; verticals: string[]; states: string[] };
type Profile = { accepts: Accepts[]; handoffUrl?: string; applicationUrl?: string };
type Listed = { publisher: Publisher; profile?: Profile };

const REQUESTS: Record<string, string> = {
  quote_request: "Anonymous quote requests",
  application: "Applications",
  prequalification: "Prequalification requests",
  preapproval: "Preapproval requests",
  competing_offer: "Requests to beat another offer",
};
const plain = (word: string) => word.replace(/_/g, " ");

/** A publisher's signed profile. Services publish none, and the registry answers 404 for them. */
const getProfile = async (publisherId: string) => {
  try {
    const entry = await getJson<{ published: { record: Profile } }>(
      `/v1/registry/records/${encodeURIComponent(`${publisherId}/profile`)}`,
    );
    return entry.published.record;
  } catch (e) {
    if (e instanceof RegistryError && (e.status === 404 || e.status === 410)) return undefined;
    throw e;
  }
};

function Entry({ publisher: p, profile }: Listed) {
  const does = roleNames(p),
    serves = capNames(p),
    manifest = `https://${p.manifestHost ?? p.domain}/.well-known/personal-finance.json`;
  return (
    <section>
      <h2>{p.approval.legalName ?? p.publisherId}</h2>
      <p>
        <span className="label stable">Runs on PFP</span> The registry verified that this publisher controls{" "}
        <a href={`https://${p.domain}/`} rel="noopener nofollow">
          {p.domain}
        </a>
        , and its operator checked who runs it.
      </p>
      <div className="table-wrap">
        <table>
          <tbody>
            <tr>
              <th scope="row">Checked as</th>
              <td>{p.approval.legalName ?? ""}</td>
            </tr>
            {p.approval.nmlsId ? (
              <tr>
                <th scope="row">NMLS ID</th>
                <td>{p.approval.nmlsId}</td>
              </tr>
            ) : null}
            {p.approval.approvedAt ? (
              <tr>
                <th scope="row">Approved</th>
                <td>{p.approval.approvedAt.slice(0, 10)}</td>
              </tr>
            ) : null}
            {does.length ? (
              <tr>
                <th scope="row">Does for others</th>
                <td>{does.join(", ")}</td>
              </tr>
            ) : null}
            {serves.length ? (
              <tr>
                <th scope="row">Serves</th>
                <td>{serves.join(", ")}</td>
              </tr>
            ) : null}
            {profile?.accepts.map((a) => (
              <tr key={`${a.requestType}:${a.verticals.join()}:${a.states.join()}`}>
                <th scope="row">{REQUESTS[a.requestType] ?? plain(a.requestType)}</th>
                <td>
                  {a.verticals.map(plain).join(", ")}, in {a.states.join(", ")}
                </td>
              </tr>
            ))}
            {profile?.handoffUrl ? (
              <tr>
                <th scope="row">Finish a quote request</th>
                <td>
                  <a href={profile.handoffUrl} rel="noopener nofollow">
                    {profile.handoffUrl}
                  </a>
                </td>
              </tr>
            ) : null}
            {profile?.applicationUrl ? (
              <tr>
                <th scope="row">Start or share an application</th>
                <td>
                  <a href={profile.applicationUrl} rel="noopener nofollow">
                    {profile.applicationUrl}
                  </a>
                </td>
              </tr>
            ) : null}
            <tr>
              <th scope="row">Its manifest</th>
              <td>
                <a href={manifest} rel="noopener nofollow">
                  {manifest}
                </a>
              </td>
            </tr>
            <tr>
              <th scope="row">Publisher id</th>
              <td>
                <code>{p.publisherId}</code>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Everything the registry lists at a domain. One company may run more than one publisher there. */
export function Listing({ domain }: { domain: string }) {
  const [found, setFound] = useState<Listed[] | "error" | null>(null);
  useEffect(() => {
    let left = false;
    setFound(null);
    getPublishers()
      .then((all) =>
        Promise.all(
          all
            .filter((p) => listedDomain(p) && p.domain?.toLowerCase() === domain)
            .map(async (publisher) => ({ publisher, profile: await getProfile(publisher.publisherId) })),
        ),
      )
      .then((entries) => left || setFound(entries))
      .catch(() => left || setFound("error"));
    return () => {
      left = true;
    };
  }, [domain]);
  return (
    <div aria-live="polite">
      {found === null ? <p className="check-wait">Reading the registry…</p> : null}
      {found === "error" ? (
        <p className="check-error">The registry couldn't be reached. Try again in a moment.</p>
      ) : null}
      {Array.isArray(found) && !found.length ? (
        <p>
          <strong>No publisher at {domain} is approved on this registry.</strong> A site that shows a "Runs on PFP"
          badge for this domain isn't backed by a listing here.
        </p>
      ) : null}
      {Array.isArray(found) ? found.map((e) => <Entry key={e.publisher.publisherId} {...e} />) : null}
    </div>
  );
}

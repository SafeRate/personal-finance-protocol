import type { Story } from "#/model";

const SIDES = [
  ["Shopper's side", "shopper"],
  ["Between them", "router"],
  ["Companies", "provider"],
] as const;

/** Who is in the story, by the side each is on. */
export function Cast({ story }: { story: Story }) {
  return (
    <section className="cast" aria-labelledby="cast-h">
      <h2 id="cast-h">Who is in this story</h2>
      <div className="sides">
        {SIDES.map(([name, side]) => {
          const parties = story.parties.filter((p) => p.side === side);
          return parties.length ? (
            <div key={side}>
              <h3>{name}</h3>
              <dl>
                {parties.map((p) => (
                  <div key={p.id}>
                    <dt>{p.legalName ?? p.name}</dt>
                    <dd>
                      {p.role.replace(/\.?$/, ".")}
                      {p.nmlsId ? ` NMLS ${p.nmlsId}.` : ""}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null;
        })}
      </div>
      {story.castNote ? <p className="cast-note">{story.castNote}</p> : null}
    </section>
  );
}

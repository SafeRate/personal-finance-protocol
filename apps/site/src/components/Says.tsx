/**
 * What a disclosure's summary says: one thing while it is shut, another while it is open, so it says what pressing it
 * will do. Both are in the page, and the stylesheet shows the one that fits (site/style.css).
 */
export const Says = ({ shut, open }: { shut: string; open: string }) => (
  <>
    <span className="when-shut">{shut}</span>
    <span className="when-open">{open}</span>
  </>
);

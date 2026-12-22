import { useId, type ReactNode } from "react";
import type { Category, Department } from "../../core/definition.ts";
import { useIssuer } from "../hooks/issuer.ts";
import { Arrow, Chevron } from "../ui/icons.tsx";
import { Link, usePageFocus } from "./frame.tsx";

export function Hero({ title, children }: { title: string; children?: ReactNode }) {
  const { definition } = useIssuer();
  const ref = usePageFocus("portal");
  const hero = definition.brand.hero;
  return (
    <section className="issuer-hero" style={hero ? { backgroundImage: `url("${hero.src}")` } : undefined}>
      {hero?.alt ? <span className="issuer-visually-hidden">{hero.alt}</span> : null}
      <div className="issuer-wrap">
        <div className="issuer-hero-panel">
          <h1 ref={ref} tabIndex={-1}>{title}</h1>
          {definition.brand.tagline ? <p>{definition.brand.tagline}</p> : null}
          {children ? <div className="issuer-hero-actions">{children}</div> : null}
        </div>
      </div>
    </section>
  );
}

/** One category's card: its departments as links, or a plain statement that nothing is offered here. */
export function CategoryCard({ category }: { category: Category }) {
  const { definition } = useIssuer();
  const departments = category.departments
    .map((id) => definition.departments.find((item) => item.id === id))
    .filter((item): item is Department => Boolean(item));
  const headingId = useId();
  return (
    <section className="issuer-card" aria-labelledby={headingId}>
      <h3 id={headingId}>{category.title}</h3>
      <p className="issuer-card-blurb">{category.blurb}</p>
      {departments.length ? (
        <ul className="issuer-card-links">
          {departments.flatMap((department) =>
            department.offerings.map((id) => {
              const offering = definition.offerings.find((item) => item.id === id);
              if (!offering) return null;
              return (
                <li key={`${department.id}:${id}`}>
                  <Link to={`/departments/${department.id}`}>
                    Request your {offering.title} <span className="issuer-nowrap">credential<Chevron /></span>
                  </Link>
                </li>
              );
            }),
          )}
        </ul>
      ) : (
        <p className="issuer-card-soon">
          <span className="issuer-tag">Coming soon</span>
          <span className="issuer-visually-hidden">: nothing is available to request here yet.</span>
        </p>
      )}
    </section>
  );
}

export function CategoryGrid({ title = "Explore by Category" }: { title?: string }) {
  const { definition } = useIssuer();
  return (
    <section className="issuer-categories" id="categories" aria-labelledby="issuer-categories-title">
      <div className="issuer-wrap">
        <h2 id="issuer-categories-title">{title}</h2>
        <div className="issuer-card-grid">
          {definition.categories.map((category) => <CategoryCard key={category.id} category={category} />)}
        </div>
      </div>
    </section>
  );
}

export function Portal({ title }: { title?: string }) {
  const { definition } = useIssuer();
  const set = definition.sets[0];
  return (
    <>
      <Hero title={title ?? definition.brand.name}>
        {set ? <Link to={`/get/${set.id}`} className="issuer-pill issuer-pill-primary">{set.title}<Arrow /></Link> : null}
        <Link to="/#categories" className="issuer-pill issuer-pill-light">Explore categories<Arrow /></Link>
      </Hero>
      <CategoryGrid />
    </>
  );
}

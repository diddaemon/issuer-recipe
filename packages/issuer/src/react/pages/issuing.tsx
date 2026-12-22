import type { Department, Offering, OfferingSet } from "../../core/definition.ts";
import type { PersonView } from "../../core/api.ts";
import { useIssue, useIssuer, useRecords, useSession } from "../hooks/issuer.ts";
import { Arrow } from "../ui/icons.tsx";
import { AsyncBoundary, LoadingRegion, StaleNotice } from "../ui/loading.tsx";
import { BatchProgress, IssueButton, IssueButtonSkeleton, OfferingCard, OfferingCardSkeleton } from "./credentials.tsx";
import { Link, PageBody, PageHead } from "./frame.tsx";
import { SignIn } from "./signin.tsx";

function Delivery({ person }: { person: PersonView }) {
  return (
    <p className="issuer-delivery">
      Signed in as <strong>{person.displayName}</strong>. Credentials go to the wallet registered to{" "}
      <strong>{person.maskedEmail}</strong>.
    </p>
  );
}

function RecordsStale() {
  return <StaleNotice stale={useRecords().stale} />;
}

/** A set's credentials and its one button, once the person's records have loaded. */
function SetIssuing({ set }: { set: OfferingSet }) {
  const flow = useIssue(set.id);
  return (
    <>
      <RecordsStale />
      <div className="issuer-offerings">
        {flow.credentials.map((credential) => <OfferingCard key={credential.offering.id} credential={credential} />)}
      </div>
      <div className="issuer-actions">
        <IssueButton flow={flow} />
      </div>
      <BatchProgress flow={flow} />
    </>
  );
}

function SetSkeleton({ offerings }: { offerings: Offering[] }) {
  return (
    <LoadingRegion label="Loading your records…">
      <div className="issuer-offerings">
        {offerings.map((offering) => <OfferingCardSkeleton key={offering.id} offering={offering} />)}
      </div>
      <div className="issuer-actions">
        <IssueButtonSkeleton />
      </div>
    </LoadingRegion>
  );
}

/** A set: every credential in it, issued with one click. */
export function SetPage({ set }: { set: OfferingSet }) {
  const { definition } = useIssuer();
  const { person } = useSession();
  const offerings = set.offerings
    .map((id) => definition.offerings.find((item) => item.id === id))
    .filter((item): item is Offering => item !== undefined);
  return (
    <>
      <PageHead title={set.title} lead={set.summary} trail={[{ to: "/", label: "Explore" }, { label: set.title }]} />
      <PageBody>
        {person ? (
          <>
            <Delivery person={person} />
            <AsyncBoundary what="your records" fallback={<SetSkeleton offerings={offerings} />}>
              <SetIssuing set={set} />
            </AsyncBoundary>
          </>
        ) : (
          <SignIn />
        )}
      </PageBody>
    </>
  );
}

/** One credential with its own button. */
function OfferingIssuing({ offering }: { offering: Offering }) {
  const flow = useIssue(offering.id);
  const credential = flow.credentials[0];
  if (!credential) return null;
  return (
    <OfferingCard credential={credential}>
      <IssueButton flow={flow} />
    </OfferingCard>
  );
}

function DepartmentSkeleton({ offerings }: { offerings: Offering[] }) {
  return (
    <LoadingRegion label="Loading your records…">
      <div className="issuer-offerings">
        {offerings.map((offering) => (
          <OfferingCardSkeleton key={offering.id} offering={offering}>
            <IssueButtonSkeleton />
          </OfferingCardSkeleton>
        ))}
      </div>
    </LoadingRegion>
  );
}

/** A department: the credentials it issues, one at a time. */
export function DepartmentPage({ department }: { department: Department }) {
  const { definition } = useIssuer();
  const { person } = useSession();
  const category = definition.categories.find((item) => item.departments.includes(department.id));
  const offerings = department.offerings
    .map((id) => definition.offerings.find((item) => item.id === id))
    .filter((item): item is Offering => item !== undefined);
  const set = definition.sets.find((item) => department.offerings.some((id) => item.offerings.includes(id)));
  return (
    <>
      <PageHead
        title={department.name}
        lead={department.blurb}
        trail={[{ to: "/", label: "Explore" }, ...(category ? [{ to: "/#categories", label: category.title }] : []), { label: department.name }]}
      />
      <PageBody>
        {person ? (
          <>
            <Delivery person={person} />
            <AsyncBoundary what="your records" fallback={<DepartmentSkeleton offerings={offerings} />}>
              <RecordsStale />
              <div className="issuer-offerings">
                {offerings.map((offering) => <OfferingIssuing key={offering.id} offering={offering} />)}
              </div>
            </AsyncBoundary>
          </>
        ) : (
          <SignIn />
        )}
        {set && set.offerings.length > 1 ? (
          <aside className="issuer-aside">
            <h2>{set.title}</h2>
            <p>{set.summary}</p>
            <Link to={`/get/${set.id}`} className="issuer-text-link">{set.title}<Arrow /></Link>
          </aside>
        ) : null}
      </PageBody>
    </>
  );
}

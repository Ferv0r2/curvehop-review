import type { PublicCompanyPanels } from "@/lib/public-company-panels";
type FilingView = SubsidiaryFiling | PublicCompanyPanels["subsidiaries"]["filings"][number];
const anchorFor = (filing: FilingView) => "anchor" in filing ? filing.anchor : filingAnchor(filing.rceptNo);
import { RestorableDetails } from "@/components/restorable-details";
import type { CompanyResearch } from "@/lib/research";
import { dartPeriodEnd, dartPriorPeriod, dartStakeText } from "@/lib/dart-wording";
import { Citations } from "@/components/research-view";
import { RelDate } from "@/components/rel-date";

/** The collector stores at most this many characters of a note; a note this long may be cut. */
export const STORED_NOTE_MAX = 200;

export { companySubsidiaries, withoutSuppressedFacts, filingAnchor } from "@/lib/company-subsidiaries";
export type { SubsidiaryRow, SubsidiaryFiling, CompanySubsidiaries } from "@/lib/company-subsidiaries";
import { filingAnchor, type SubsidiaryRow, type SubsidiaryFiling } from "@/lib/company-subsidiaries";
const endOf = dartPeriodEnd, priorOf = dartPriorPeriod, stakeText = dartStakeText;

function Stake({ row, period }: { row: Pick<SubsidiaryRow, "prior" | "current">; period: string }) {
  if (row.prior === null && row.current === null) return <p className="relation-stake">지분 표기 없음(-)</p>;
  return (
    <p className="relation-stake">
      지분 <span className="relation-value">{endOf(priorOf(period))} {stakeText(row.prior)}</span>
      <span className="visually-hidden">에서 </span>{" "}
      <span className="relation-value">
        <span aria-hidden="true">→ </span>
        {endOf(period)} {stakeText(row.current)}
      </span>
      <span className="visually-hidden">{row.current === null ? "으로" : "로"}</span>
    </p>
  );
}

function Filing({ company, filing, id }: { company?: { evidence: import("@/lib/public-page-model").PublicCitation[] }; filing: FilingView; id?: string }) {
  const evidence = "sources" in filing ? filing.sources : company!.evidence.filter(e => filing.evidenceIds.includes(e.id));
  return (
    <div className="relation-filing" id={id}>
      <div className="fact-meta relation-filing-meta">
        <span>
          <strong>{filing.title}</strong>
          {filing.receivedOn && <> · 공시 <RelDate value={filing.receivedOn} /></>} · 지분이 바뀐 종속기업만 실려 있어요
        </span>
        <Citations company={{ evidence }} ids={evidence.map(e => e.id)} />
      </div>
      <ul className="relation-rows">
        {filing.rows.map(row => (
          <li key={row.id}>
            <span className="relation-org">{row.name}</span>
            <Stake row={row} period={filing.period} />
            {row.note && <p className="relation-note">보고서 비고: “{row.note}”</p>}
            {row.note && row.note.length >= STORED_NOTE_MAX && (
              <div className="fact-meta">
                <span>비고 앞부분만 저장돼 있어요</span>
                <Citations company={{ evidence }} ids={evidence.map(e => e.id)} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * 종속기업 지분 변화: one group per filing, newest open, older ones behind one
 * native disclosure. Rows are list items in the report's table order. No
 * operating-entity row and no identifiers; nothing renders without rows.
 */
export function CompanyRelationsBlock({ company, filings }: { company?: { evidence: import("@/lib/public-page-model").PublicCitation[] }; filings: FilingView[] }) {
  if (!filings.length) return null;
  const [newest, ...older] = filings;
  return (
    <div id="company-relations" className="company-relations">
      <h3>종속기업 지분 변화</h3>
      <p className="research-caption">종속기업은 운영 법인과 다른 법인이에요.</p>
      <Filing company={company} filing={newest} id={anchorFor(newest)} />
      {older.length > 0 && (
        <>
          {/* Timeline links to older filings land on the closed disclosure itself; one element holds one id. */}
          {older.slice(1).map(filing => <span key={anchorFor(filing)} id={anchorFor(filing)} className="relation-anchor" />)}
          <RestorableDetails className="relation-older" id={anchorFor(older[0])}>
            <summary>이전 공시 {older.length}건</summary>
            {older.map(filing => <Filing key={anchorFor(filing)} company={company} filing={filing} />)}
          </RestorableDetails>
        </>
      )}
    </div>
  );
}

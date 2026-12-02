import Link from "next/link";
import type { AboutMockup } from "@/lib/about-mockup";

const DEMO = "시연용 예시 데이터";
const COMPANY_LOGO = "/brand/fervorlab-symbol.png";

function ExampleLabel({ name }: { name: string }) {
  return <div className="intro-example-company">
    <img src={COMPANY_LOGO} alt="" width="40" height="40" loading="lazy" decoding="async" />
    <div className="intro-example-label"><span>{DEMO}</span>{name}</div>
  </div>;
}

/** A specimen, not a live company page. Its apparent menus and jobs are plain text. */
function ResearchScreen({ mockup }: { mockup: AboutMockup }) {
  const subscribers = mockup.timeline.months.at(-1)?.value;
  return <figure className="intro-demo" data-demo="hero" aria-label="커브홉 회사 리서치 화면 예시">
    <div className="intro-product-window">
      <div className="intro-window-bar"><img src="/brand/curvehop-wordmark.svg" alt="커브홉" width="96" height="22" /><span>{DEMO}</span></div>
      <div className="intro-research-screen">
        <p className="intro-screen-return">기업 목록</p>
        <div className="intro-screen-identity">
          <img src={COMPANY_LOGO} alt={`${mockup.identity.name} 로고`} width="56" height="56" decoding="async" />
          <div><h3>{mockup.identity.name}</h3><p>{mockup.basics[1].value}</p><p>지원 전에 살펴볼 내용: 사업·제품, 팀 이야기, 직무 이야기</p></div>
        </div>
        <dl className="intro-screen-overview">
          <div><dt>설립일</dt><dd>{mockup.basics[0].value}</dd></div>
          <div><dt>주요 산업·도메인</dt><dd>{mockup.basics[1].value}</dd></div>
          <div><dt>인원 규모</dt><dd>{subscribers?.toLocaleString("ko-KR") ?? "미확인"}{subscribers !== undefined && "명"}<small>국민연금 가입자 · 예시</small></dd></div>
          <div><dt>투자 시리즈</dt><dd className="intro-screen-muted">미확인</dd></div>
        </dl>
        <p className="intro-screen-hiring"><strong>채용 공고 {mockup.hiring.currentCount}건</strong><span>{mockup.jobs.map(job => job.role).join(" · ")} 등</span></p>
        <div className="intro-screen-tabs" aria-label="회사 화면의 메뉴 예시"><span>팀 이야기</span><span>채용 공고</span><span>회사 이야기</span><span>회사 현황</span><span>전체 출처</span></div>
        <div className="intro-screen-columns">
          <div className="intro-screen-team"><p className="intro-screen-kicker">인재상과 팀</p><h4>그래서, 어떤 사람을 원하나요?</h4><p>{mockup.story.team.principle}</p><p className="intro-screen-meta">팀 이야기 · {DEMO}</p><span className="intro-screen-reading">인재상과 팀 이야기 읽기</span></div>
          <div className="intro-screen-jobs"><h4>서울·판교 채용 공고</h4>{mockup.jobs.map(job => <article key={job.title}><strong>{job.title}</strong><p>{job.experience}</p><small>{job.place}</small></article>)}</div>
        </div>
      </div>
    </div>
    <figcaption className="intro-window-caption">{mockup.identity.name} 이름을 사용한 가상 데이터예요. 실제 회사 정보가 아니에요.</figcaption>
  </figure>;
}

export function EditorialLanding({ mockup }: { mockup: AboutMockup }) {
  const name = mockup.identity.name;
  const subscribers = mockup.timeline.months.at(-1)?.value;
  const job = mockup.jobs[0];
  return <>
    <div className="intro-wrap">
      <section className="intro-hero" aria-labelledby="intro-title">
        <div><p className="intro-eyebrow">공고 너머의 기업 리서치, 커브홉</p><h1 id="intro-title">공고 너머,<br /><span>회사를 발견하세요.</span></h1>
          <p className="intro-lead">회사 소개부터 팀 이야기, 공식 채용 공고까지.<br />흩어진 정보를 커브홉에서 이어 읽고<br />지원할 곳을 찾아보세요.</p>
          <div className="intro-actions"><Link className="intro-button" href="/companies" prefetch={false}>회사 둘러보기</Link><a className="intro-text-link" href="#intro-company">커브홉 살펴보기 <span aria-hidden="true">↓</span></a></div>
          <p className="intro-note intro-hero-note">서울·판교의 회사 · 공개 자료와 공식 채용 공고</p>
        </div>
        <ResearchScreen mockup={mockup} />
      </section>
      <div className="intro-intro-line"><p>회사를 찾고, 알아보고, 다음 가능성까지.</p><span>지원할 곳을 알아가는 과정을 커브홉에서.</span></div>
    </div>
    <section className="intro-section" id="intro-company" aria-labelledby="intro-company-title">
      <div className="intro-wrap intro-benefit-layout">
        <div className="intro-benefit-copy"><span className="intro-section-index">01 · 회사 이해하기</span><h2 id="intro-company-title">무엇을 만드는 회사인지,<br />공고 옆에서 알아보세요.</h2><p>이름은 들어봤지만 무슨 일을 하는지는 막막했던 회사.<br />제품과 사업, 규모와 변화를 함께 살펴보며 회사의 윤곽을 잡아요.</p><ul className="intro-benefit-points"><li>사업과 제품</li><li>규모와 변화</li><li>공식 채용 공고</li></ul><Link className="intro-text-link" href="/companies" prefetch={false}>궁금한 회사 찾아보기</Link></div>
        <figure className="intro-example" data-demo="business"><ExampleLabel name={name} /><h3>이 회사는 누구의<br />어떤 문제를 풀고 있을까요?</h3><p>{mockup.story.business}</p><dl className="intro-demo-facts"><div><dt>주요 사업</dt><dd>{mockup.basics[1].value}</dd></div><div><dt>설립</dt><dd>{mockup.basics[0].value}</dd></div><div><dt>국민연금 가입자</dt><dd>{subscribers?.toLocaleString("ko-KR") ?? "미확인"}{subscribers !== undefined && "명"} <small>예시 수치</small></dd></div></dl><figcaption className="intro-example-source">회사 소개·인원 자료를 함께 보여주는 시연 화면이에요.<br />실제 {name}의 사업·설립일·인원 정보가 아니에요.</figcaption></figure>
      </div>
    </section>
    <section className="intro-section intro-work-section" aria-labelledby="intro-work-title">
      <div className="intro-wrap intro-benefit-layout">
        <div className="intro-benefit-copy"><span className="intro-section-index">02 · 내가 맡을 일 살펴보기</span><h2 id="intro-work-title">직무 이름만으로<br />그려지지 않던 일까지.</h2><p>공고에 적힌 업무와 팀이 공개한 이야기를 함께 읽어요. 어떤 제품을 만들고, 어떤 문제를 풀고 있는지 살펴보면 지원할 역할이 더 선명해져요.</p><Link className="intro-text-link" href="/jobs" prefetch={false}>관심 있는 공고 살펴보기</Link></div>
        <figure className="intro-example intro-white" data-demo="role"><ExampleLabel name={name} /><h3>{job.title}</h3><p>{job.experience}<br />{job.place}</p><div className="intro-follow-question"><p>공고 옆에서 읽는 팀 이야기</p><h4>결제 정산 시스템을<br />왜 새 플랫폼으로 옮겼을까요?</h4><p className="intro-demo-story">{mockup.story.team.principle}</p></div><figcaption className="intro-example-source">공고와 팀 이야기를 함께 보여주는 시연 화면이에요.<br />실제 채용 공고나 {name}의 근무 경험이 아니에요.</figcaption></figure>
      </div>
    </section>
    <section className="intro-section" aria-labelledby="intro-discover-title">
      <div className="intro-wrap">
        <div className="intro-discover-intro"><div><span className="intro-section-index">03 · 새로운 회사 발견하기</span><h2 id="intro-discover-title">아는 회사 밖에도,<br />읽어보고 싶은 일이 있어요.</h2></div><p>회사 이름을 먼저 몰라도 괜찮아요. 관심 가는 사업과 팀 이야기를 읽다가, 그 회사의 다른 이야기와 채용 공고도 살펴보세요.</p></div>
        <figure className="intro-discovery-demo" data-demo="discovery"><div className="intro-story-grid"><article className="intro-story-item"><p>{name} · 읽던 이야기</p><h3>결제 정산 시스템을<br />왜 새 플랫폼으로 옮겼을까요?</h3><span className="intro-story-topic">사업과 팀의 문제에서 시작해요</span></article>{mockup.story.connections.map(item => <article className="intro-story-item" key={item.company}><p>{item.company}</p><h3>{item.question}</h3><span className="intro-story-topic">{item.reason}</span></article>)}</div><figcaption>{DEMO} · 위 회사와 이야기는 탐색 흐름을 보여주는 가상 예시예요.</figcaption></figure>
        <div className="intro-discover-action"><p>관심 가는 이야기에서 다음 회사를 만나보세요.</p><Link className="intro-text-link" href="/discover" prefetch={false}>다른 회사 이야기 둘러보기</Link></div>
      </div>
    </section>
    <div className="intro-wrap intro-quiet-evidence"><p><strong>궁금한 내용은 원문까지.</strong> 회사가 공개한 자료와 공식 공고를 출처·시점과 함께 읽어요.</p><Link href="/discover" prefetch={false}>실제 리서치 읽기</Link></div>
    <section className="intro-closing" aria-labelledby="intro-closing-title"><div className="intro-wrap intro-closing-inner"><div><h2 id="intro-closing-title">다음에 지원할 곳,<br />커브홉에서 알아보세요.</h2><p>궁금했던 회사부터, 아직 몰랐던 팀까지.</p></div><Link className="intro-button" href="/companies" prefetch={false}>회사 둘러보기</Link></div></section>
  </>;
}

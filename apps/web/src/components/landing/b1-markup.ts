/** Static markup of the hero (the workbench in its key state, drawn from the sample statement). */
export const HERO_MARKUP = String.raw`<div class="hero" id="hero">
  <nav class="nav rise d1" aria-label="Main">
    <a class="brand" href="/"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3.5" y="1.5" width="13" height="17" rx="2.5" stroke="#f2f1ee" stroke-width="1.4"/><path d="M3.5 12.5h13" stroke="#ffb224" stroke-width="1.4"/><path d="M6.5 5.5h7M6.5 8.5h5" stroke="#a4a39f" stroke-width="1.2" stroke-linecap="round"/></svg>Erstwhile</a>
    <div class="links"><a href="#how">How it works</a><a href="#detectors">Detectors</a><a href="/verify">Verify a report</a></div>
    <a class="btn-sm" href="/app">Open the workbench</a>
  </nav>

  <div class="copy" id="copy">
    <h1 class="rise d2">It said <span class="fig">32,000.00</span> before.</h1>
    <p class="sub rise d3">Drag the statement back one revision. Erstwhile recovers the earlier version from inside the PDF, flags the changed figure, and checks whether the balance still adds up.</p>
    <div class="ctas rise d4"><a class="btn btn-p" href="/app">Open the workbench</a><a class="btn btn-g" href="/verify">Verify a report</a></div>
    <p class="proof rise d4"><span class="dot"></span><span>Runs in your browser</span><span>·</span><span><b>12</b> independent detectors</span><span>·</span><span>ENFSI verbal scale</span></p>
  </div>

  <div class="stage rise d5" id="stage">
    <article class="wb" id="object" data-rev="1" aria-label="Erstwhile workbench: the sample statement, its two revisions and four findings">
      <header class="wb-head">
        <div class="wb-file"><span class="mono">aravalli-statement.pdf</span><span class="sep"></span><span class="muted">Aravalli Co-operative Bank · statement of account · 1 page</span></div>
        <div class="wb-view"><span class="pill"><i></i><span id="revName">Revision 1 of 2</span></span><span class="mono" id="revBytes">bytes 0–24,667</span></div>
      </header>
      <div class="wb-body">
        <div class="mrail" id="mrail">
          <div class="mtrack" id="mtrack"><i class="ms1"></i><i class="ms2"></i><i class="mph" id="mph"></i></div>
          <div class="mlab"><span><b>revision 0</b> · bytes 0–19,587</span><span class="m1"><b>revision 1</b> · appended</span></div>
        </div>
        <!-- rail: byte 0 at the top, each %%EOF at its real offset -->
        <div class="rail" id="rail" role="slider" tabindex="0" aria-label="Revision playhead: drag to view an earlier revision" aria-valuemin="0" aria-valuemax="1" aria-valuenow="1" aria-valuetext="revision 1">
          <div class="rail-h">File · <span class="mono">24,667 bytes</span></div>
          <div class="track" id="track">
            <i class="seg s1" id="s1"></i><i class="seg s2" id="s2"></i><i class="upd" id="upd"></i>
            <i class="tick t0"></i><i class="tick" id="k0"></i><i class="tick" id="k1"></i>
            <span class="eof mono b0" style="top:0">byte 0</span>
            <span class="eof mono" id="e0">%%EOF</span><span class="eof mono" id="e1">%%EOF</span>
            <span class="rl" id="lab0"><b>revision 0</b><span class="mono">bytes 0–19,587</span><span class="tool">Aravalli Statements 4.2</span></span>
            <span class="rl" id="lab1"><b>revision 1</b><span class="tool t-r1">Adobe Acrobat Pro</span></span>
            <span class="ph" id="ph" aria-hidden="true"></span>
          </div>
        </div>

        <div class="page" id="page">
          <div class="sheet">
            <div class="sh-top"><b>Aravalli Co-operative Bank</b><span>Statement of account · Savings · INR</span></div>
            <div class="tbl" role="table" aria-label="Statement rows">
              <div class="tr th" role="row"><span>Date</span><span>Description</span><span class="r c-debit">Debit</span><span class="r">Credit</span><span class="r">Balance</span></div>
              <div class="tr" role="row"><span class="d">01-11-2026</span><span class="t">Opening balance</span><span class="c-debit"></span><span></span><span class="n">12,400.00</span></div>
              <div class="tr salary" role="row" id="rowSalary"><span class="d">01-11-2026</span><span class="t">Salary credit ACME</span><span class="c-debit"></span>
                <span class="n"><span class="amt cell-hi" id="credit"><span class="roll" id="cr0"></span>2,000.00<span class="lead lead-f2" id="leadF2"></span><span class="chip chip-f2" id="chipF2"><span class="fn">F2</span><span class="lbl">revision text diff</span></span></span></span>
                <span class="n"><span class="amt cell-hi" id="bal">44,400.00</span></span></div>
              <div class="redo" id="redo">
                <div class="redo-in">
                  <span class="lbl">re-add</span>
                  <span class="eq">12,400.00 + <span class="roll" id="cr1"></span>2,000.00 = <b><span class="roll" id="sum0"></span>4,400.00</b></span>
                  <span class="st">
                    <span class="swap ok on" id="stOk"><svg viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.3l2.3 2.2 4.7-5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="tx">adds up to the stated balance</span></span>
                    <span class="swap no" id="stNo"><span class="mono">≠ 44,400.00</span><span class="tx">stated</span><span class="fn">F3</span></span>
                  </span>
                </div>
                <span class="lead lead-f3" id="leadF3"></span>
              </div>
              <div class="tr" role="row"><span class="d">03-11-2026</span><span class="t">UPI grocery store</span><span class="n c-debit">1,860.00</span><span></span><span class="n">42,540.00</span></div>
              <div class="tr" role="row"><span class="d">05-11-2026</span><span class="t">UPI rent</span><span class="n c-debit">15,000.00</span><span></span><span class="n">27,540.00</span></div>
              <div class="tr" role="row"><span class="d">09-11-2026</span><span class="t">Electricity bill</span><span class="n c-debit">2,315.00</span><span></span><span class="n">25,225.00</span></div>
              <div class="tr" role="row"><span class="d">14-11-2026</span><span class="t">ATM withdrawal</span><span class="n c-debit">5,000.00</span><span></span><span class="n">20,225.00</span></div>
              <div class="tr" role="row"><span class="d">18-11-2026</span><span class="t">NEFT from R. Sharma</span><span class="c-debit"></span><span class="n">3,500.00</span><span class="n">23,725.00</span></div>
              <div class="tr" role="row"><span class="d">22-11-2026</span><span class="t">Mobile recharge</span><span class="n c-debit">399.00</span><span></span><span class="n">23,326.00</span></div>
            </div>
          </div>
        </div>

        <aside class="finds" aria-label="Findings">
          <div class="finds-h"><span>Findings</span><span class="mono" id="fcount">0 of 4</span></div>
          <div class="fi" id="fi1" data-f="1"><span class="fn">F1</span><div><div class="tt">Revision 1 rewrote document content</div><div class="mt">incremental update · <span class="mono">bytes 19,587–24,667</span></div></div></div>
          <div class="fi" id="fi2" data-f="2"><span class="fn">F2</span><div><div class="tt">Revision 1 changed <span class="mono">32,000.00</span> to <span class="mono">82,000.00</span></div><div class="mt">revision text diff · page 1</div></div></div>
          <div class="fi" id="fi3" data-f="3"><span class="fn">F3</span><div><div class="tt">Running balance breaks at Salary credit ACME</div><div class="mt">ledger arithmetic · <span class="mono">expected 94,400.00</span></div></div></div>
          <div class="fi" id="fi4" data-f="4"><span class="fn">F4</span><div><div class="tt">Adobe Acrobat Pro wrote revision 1</div><div class="mt">editor fingerprint · producer</div></div></div>
        </aside>
      </div>
      <footer class="wb-foot">
        <span class="k">Evidence</span>
        <span class="ev"><span>Weighed on the ENFSI verbal scale</span><span class="slot"><i></i>__BAND__ support · LR __LR__</span></span>
        <span class="right"><span>12 detectors ran · 4 findings</span></span>
      </footer>
    </article>
  </div>
</div>`;

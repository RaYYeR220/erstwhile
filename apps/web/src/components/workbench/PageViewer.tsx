'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { openPdf, parsePdf, pixelDiff, revisionPrefix, type Finding, type PdfView, type RenderedPage, type RevisionInfo } from '@erstwhile/engine';
import { domBackend, ensureEngine } from '@/lib/engine/browser';

type Box = [number, number, number, number];

function toCss(r: RenderedPage, box: Box) {
  const [a, b, c, d, e, f] = r.transform;
  const pts = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map(([x, y]) => [a * x! + c * y! + e, b * x! + d * y! + f]);
  const xs = pts.map((p) => p[0]!);
  const ys = pts.map((p) => p[1]!);
  const sx = 100 / r.width;
  const sy = 100 / r.height;
  return { left: `${Math.min(...xs) * sx}%`, top: `${Math.min(...ys) * sy}%`, width: `${(Math.max(...xs) - Math.min(...xs)) * sx}%`, height: `${(Math.max(...ys) - Math.min(...ys)) * sy}%` };
}

interface Props {
  bytes: Uint8Array;
  findings: Finding[];
  active: string | null;
  onSelect: (id: string) => void;
}

/**
 * Renders any revision of the document and lays the findings over it. Moving
 * the revision slider back shows the page as it stood before each update, with
 * the pixels that changed outlined.
 */
export function PageViewer({ bytes, findings, active, onSelect }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const views = useRef(new Map<number, Promise<PdfView>>());
  const [revisions, setRevisions] = useState<RevisionInfo[]>([]);
  const [rev, setRev] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [render, setRender] = useState<RenderedPage | null>(null);
  const [changed, setChanged] = useState<Box[]>([]);

  useEffect(() => {
    let live = true;
    (async () => {
      await ensureEngine();
      const parsed = await parsePdf(bytes);
      if (!live) return;
      setRevisions(parsed.revisions);
      setRev(parsed.revisions.length - 1);
    })();
    const cache = views.current;
    return () => {
      live = false;
      for (const v of cache.values()) void v.then((x) => x.destroy());
      cache.clear();
    };
  }, [bytes]);

  const view = (i: number) => {
    let v = views.current.get(i);
    if (!v) {
      v = openPdf(i === revisions.length - 1 ? bytes : revisionPrefix(bytes, revisions[i]!));
      views.current.set(i, v);
    }
    return v;
  };

  useEffect(() => {
    if (!revisions.length) return;
    let live = true;
    (async () => {
      const v = await view(rev);
      setPages(v.pageCount);
      const p = Math.min(page, v.pageCount);
      const scale = Math.min(2.5, (window.devicePixelRatio || 1) * 1.4);
      const img = await v.render(p, scale, domBackend);
      if (!live || !canvas.current) return;
      canvas.current.width = img.width;
      canvas.current.height = img.height;
      canvas.current.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
      setRender(img);
      if (rev < revisions.length - 1) {
        const next = await (await view(rev + 1)).render(p, scale, domBackend);
        if (live) setChanged(pixelDiff(img, next).boxes);
      } else {
        setChanged([]);
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, page, revisions]);

  const latest = rev === revisions.length - 1;
  const onPage = useMemo(() => findings.filter((f) => f.bbox && (f.page ?? 1) === page), [findings, page]);

  return (
    <div className="viewer">
      <div className="viewer-bar">
        <div className="rev-scrub" role="group" aria-label="Revision">
          {revisions.map((r) => (
            <button key={r.index} className={r.index === rev ? 'on' : ''} onClick={() => setRev(r.index)} title={`${r.updateKinds.join(', ')} · ends at byte ${r.byteEnd.toLocaleString('en-US')}`}>
              rev {r.index}
            </button>
          ))}
        </div>
        <span className="viewer-meta">
          {latest ? 'As delivered' : `As it stood before revision ${rev + 1}`}
          {pages > 1 && (
            <>
              {' · '}
              <button disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button> page {page} of {pages} <button disabled={page >= pages} onClick={() => setPage(page + 1)}>›</button>
            </>
          )}
        </span>
      </div>
      <div className="sheet">
        <canvas ref={canvas} />
        {render && latest && onPage.map((f) => (
          <button key={f.id} className={`mark ${active === f.id ? 'on' : ''}`} style={toCss(render, f.bbox!)} onClick={() => onSelect(f.id)} aria-label={`${f.id}: ${f.title}`}>
            <span>{f.id}</span>
          </button>
        ))}
        {render && changed.map((b, i) => <div key={i} className="changed" style={toCss(render, b)} />)}
      </div>
    </div>
  );
}

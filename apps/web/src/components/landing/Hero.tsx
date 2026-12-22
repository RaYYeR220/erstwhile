'use client';

import { useEffect, useRef } from 'react';
import site from '@/data/site.json';
import { HERO_MARKUP } from './b1-markup';
import { mountHero } from './mount-hero';

const html = HERO_MARKUP.replace('__BAND__', site.sample.band.replace('-', ' ')).replace('__LR__', site.sample.lr.toLocaleString('en-US'));

/** The workbench in its key state, replaying the mechanism on the sample statement. */
export function Hero() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => mountHero(ref.current!, { eof: [site.sample.eof[0]!, site.sample.eof[1]!], size: site.sample.bytes }), []);
  return <div ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}

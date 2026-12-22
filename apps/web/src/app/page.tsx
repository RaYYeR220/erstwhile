import { Hero } from '@/components/landing/Hero';
import { Sections } from '@/components/landing/Sections';
import '@/components/landing/landing.css';

export default function Home() {
  return (
    <div className="lp">
      <Hero />
      <Sections />
    </div>
  );
}

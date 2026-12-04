import {useCallback, useEffect, useId, useRef} from 'react';
import {WorkspaceBrand} from './branding';
import './welcome-intro.css';

const duration = 940;

export function WelcomeIntro({session,onDone}) {
  const headingId = useId();
  const skip = useRef(null);
  const completed = useRef(false);
  const firstName = session.user.name.trim().split(/\s+/u)[0];
  const business = session.business;

  const finish = useCallback(() => {
    if (completed.current) return;
    completed.current = true;
    onDone();
  }, [onDone]);

  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    if (motion.matches || document.hidden) {
      finish();
      return;
    }

    skip.current?.focus({preventScroll:true});
    const fallback = setTimeout(finish, duration + 120);
    const onMotion = event => { if (event.matches) finish(); };
    const onVisibility = () => { if (document.hidden) finish(); };
    motion.addEventListener('change', onMotion);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(fallback);
      motion.removeEventListener('change', onMotion);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [finish]);

  return <div className="welcome-intro" role="dialog" aria-modal="true" aria-labelledby={headingId}
    style={{'--welcome-intro-duration':`${duration}ms`}}
    onAnimationEnd={event => { if (event.target === event.currentTarget) finish(); }}
    onKeyDown={event => { if (event.key === 'Escape') finish(); }}>
    <span className="welcome-intro-rings" aria-hidden="true"/>
    <div className="welcome-intro-content">
      <div className="welcome-intro-brand"><WorkspaceBrand business={business}/></div>
      <div className="welcome-intro-copy">
        <h1 id={headingId}>{firstName ? `Welcome, ${firstName}.` : 'Welcome.'}</h1>
        <p>{business?.name || 'RestoMaster Platform'}</p>
      </div>
      <span className="welcome-intro-line" aria-hidden="true"/>
    </div>
    <button type="button" className="welcome-intro-skip" ref={skip} onClick={finish} aria-label="Skip welcome animation">Skip</button>
  </div>;
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Maximize2, Minimize2 } from 'lucide-react';
import styles from './NTWarehousePanel.module.css';
import { useActivitySession } from './SessionActivityProvider';

// iPadOS can request desktop sites and identify itself as a Mac.
function preferWarehouseTab() {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
}

export default function NTWarehousePanel({ staging = false }) {
  // This tab mounts after Hub sign-in. Decide before mounting the cross-site form,
  // since iOS can block its session cookie and reject the submission with a 419.
  const [openSeparately, setOpenSeparately] = useState(preferWarehouseTab);
  const src = staging ? 'https://fix.nextrade-staging.com/admin' : 'https://nextradeindustries.com/admin';
  const title = staging ? 'NT Warehouse Staging' : 'NT Warehouse';
  const heading = <>
    <strong className={styles.title}>NT Warehouse</strong>
    <span className={staging ? styles.testBadge : styles.liveBadge}>{staging ? 'STAGING / TEST' : 'LIVE'}</span>
  </>;

  if (!openSeparately) return <EmbeddedWarehouse {...{ src, title, staging, heading }} />;

  return (
    <section aria-label={title} className={`${styles.panel} ${styles.signIn} ${staging ? styles.staging : ''}`}>
      <div className={styles.toolbar}>{heading}</div>
      <div className={styles.instructions}>
        <p>On iPhone and iPad, sign in and keep working in a new tab to avoid “419 Page Expired”.</p>
        <p lang="ar" dir="rtl">على الآيفون والآيباد، سجّل الدخول وكمّل شغلك في علامة تبويب جديدة لتجنّب خطأ 419 «انتهت صلاحية الصفحة».</p>
        <div className={styles.actions}>
          <a href={src} target="_blank" rel="noopener noreferrer" className={styles.openOut} data-warehouse-open-out="">
            <ExternalLink size={18} aria-hidden="true" />
            <span className={styles.openWords}>
              <span>Open {title} in a new tab</span>
              <span lang="ar" dir="rtl">{staging ? 'افتح المخزن التجريبي في علامة تبويب جديدة' : 'افتح المخزن في علامة تبويب جديدة'}</span>
            </span>
          </a>
        </div>
        <button type="button" className={styles.tryEmbed} onClick={() => setOpenSeparately(false)}>
          Try inside the Hub <span lang="ar" dir="rtl">جرّب داخل الهَب</span>
        </button>
      </div>
    </section>
  );
}

function EmbeddedWarehouse({ src, title, staging, heading }) {
  const [expanded, setExpanded] = useState(false);
  const [scrollWidth, setScrollWidth] = useState(1440);
  const [hasOverflow, setHasOverflow] = useState(false);
  const viewportRef = useRef(null);
  const frameRef = useRef(null);
  const activitySession = useActivitySession();
  const topScrollRef = useRef(null);
  const expandButtonRef = useRef(null);

  useEffect(() => {
    return activitySession?.registerWarehouse(frameRef.current?.contentWindow, new URL(src).origin);
  }, [activitySession, src]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const measure = () => {
      setScrollWidth(viewport.scrollWidth);
      setHasOverflow(viewport.scrollWidth > viewport.clientWidth + 1);
      if (topScrollRef.current) topScrollRef.current.scrollLeft = viewport.scrollLeft;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setExpanded(false);
        expandButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  // Scroll the outer viewport, never inspect the cross-origin warehouse document.
  const syncScroll = (event, targetRef) => {
    const target = targetRef.current;
    if (target && Math.abs(target.scrollLeft - event.currentTarget.scrollLeft) > 1) {
      target.scrollLeft = event.currentTarget.scrollLeft;
    }
  };

  return (
    <section aria-label={title} className={`${styles.panel} ${expanded ? styles.expanded : ''} ${staging ? styles.staging : ''}`}>
      <div className={styles.toolbar}>
        {heading}
        <div className={styles.actions}>
          <button type="button" ref={expandButtonRef} aria-pressed={expanded}
            aria-label={expanded ? 'Restore warehouse view' : 'Expand warehouse view'}
            title={expanded ? 'Restore warehouse view' : 'Expand warehouse view'}
            onClick={() => setExpanded(value => !value)}>
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          {/* The Hub cannot read a blank page or a 419 inside this cross-origin frame. */}
          <a href={src} target="_blank" rel="noopener noreferrer" className={styles.openOut} data-warehouse-open-out=""
            aria-label="Blank or 419? Open warehouse in its own window" title="Open warehouse in its own window">
            <ExternalLink size={16} aria-hidden="true" />
            <span className={styles.openWords}>
              <span>Blank or 419? Open in its own window</span>
              <span lang="ar" dir="rtl">شاشة فاضية أو خطأ 419؟ افتح المخزن في نافذة منفصلة</span>
            </span>
          </a>
        </div>
      </div>
      <div ref={topScrollRef} className={styles.topScroll} hidden={!hasOverflow}
        role="region" tabIndex={hasOverflow ? 0 : -1} aria-label="Warehouse horizontal scroll, top"
        onScroll={event => syncScroll(event, viewportRef)}>
        <div style={{ width: scrollWidth, height: 1 }} />
      </div>
      <div ref={viewportRef} className={styles.viewport} role="region" tabIndex={0}
        aria-label="Warehouse horizontal scroll, bottom" onScroll={event => syncScroll(event, topScrollRef)}>
        <iframe src={src} ref={frameRef} title={title} className={styles.frame} />
      </div>
    </section>
  );
}

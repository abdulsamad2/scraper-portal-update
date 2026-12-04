'use client';
import { useEffect } from 'react';

/** A link to #something inside a closed fold opens that fold, so no in-page link lands on a hidden section. */
export default function OpenFoldOnHash() {
  useEffect(() => {
    const open = () => {
      const el = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
      const fold = el?.closest('details');
      if (!el || !fold || fold.open) return;
      fold.open = true;
      el.scrollIntoView();
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  return null;
}

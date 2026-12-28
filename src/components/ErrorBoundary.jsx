'use client';
import { Component } from 'react';
import { newerHub, openNewer } from '../lib/hub-fresh';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null, opening: false };
    this.look = this.look.bind(this);
    this.retry = this.retry.bind(this);
  }

  // v55.83-ALQ.2 — whole = this box stands for the whole Hub. It then heals itself: when it appears, when the person comes back to it and
  // every 30 seconds it asks whether a repaired Hub is live, and opens that one. Nobody has to press anything.
  look() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { return Promise.resolve(false); }
    return newerHub().then((live) => {
      if (!live || !this.state.hasError || !openNewer(live)) { return false; }
      this.setState({ opening: true });
      return true;
    });
  }

  watch(on) {
    if (this.timer) { clearInterval(this.timer); this.timer = null; document.removeEventListener('visibilitychange', this.look); window.removeEventListener('pageshow', this.look); }
    if (on) { this.timer = setInterval(this.look, 30000); document.addEventListener('visibilitychange', this.look); window.addEventListener('pageshow', this.look); }
  }

  componentWillUnmount() { this.watch(false); }

  // Retry never starts an old program again when a newer one is live
  retry() {
    return newerHub().then((live) => {
      if (live && openNewer(live)) { this.setState({ opening: true }); return; }
      this.watch(false);
      this.setState({ hasError: false, error: null, errorInfo: null });
    });
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo });
    // Log to console for debugging
    console.error('🔴 ErrorBoundary caught:', error, errorInfo);
    if (this.props.whole) { this.watch(true); this.look(); }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          padding: '40px 20px', textAlign: 'center', background: '#fef2f2',
          borderRadius: 16, border: '2px solid #fecaca', margin: 16,
          fontFamily: 'system-ui, sans-serif'
        }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>⚠️</div>
          <h2 style={{ fontSize: 18, fontWeight: 800, color: '#991b1b', margin: '0 0 8px' }}>
            {this.props.label || 'Something went wrong'}
          </h2>
          <p style={{ fontSize: 13, color: '#b91c1c', margin: '0 0 4px' }}>
            حدث خطأ — يرجى المحاولة مرة أخرى
          </p>
          <p style={{ fontSize: 11, color: '#dc2626', margin: '0 0 16px', maxWidth: 400, marginInline: 'auto' }}>
            {this.state.error?.message || 'Unknown error'}
          </p>
          {this.props.whole && (
            <p role="status" data-hub-heals={this.state.opening ? 'opening' : 'looking'} style={{ fontSize: 13, color: '#1f2937', margin: '0 0 16px', lineHeight: 1.5 }}>
              {this.state.opening ? 'A repaired Hub is live. Opening it now…' : 'The Hub looks for a repaired version by itself and opens it.'}<br />
              <span lang="ar" dir="rtl">{this.state.opening ? 'فيه نسخة متصلحة، بنفتحها دلوقتي…' : 'النظام بيدوّر لوحده على نسخة متصلحة ويفتحها.'}</span>
            </p>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button onClick={this.retry}
              style={{
                padding: '8px 20px', background: '#ef4444', color: 'white',
                border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 700,
                cursor: 'pointer'
              }}>
              🔄 Retry / إعادة المحاولة
            </button>
            <button onClick={() => window.location.reload()}
              style={{
                padding: '8px 20px', background: 'white', color: '#64748b',
                border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13,
                fontWeight: 600, cursor: 'pointer'
              }}>
              Reload Page
            </button>
          </div>
          {this.props.showDetails && this.state.errorInfo && (
            <details style={{ marginTop: 16, textAlign: 'left' }}>
              <summary style={{ fontSize: 11, color: '#94a3b8', cursor: 'pointer' }}>
                Technical Details
              </summary>
              <pre style={{
                fontSize: 10, color: '#64748b', background: '#f8fafc',
                padding: 12, borderRadius: 8, overflow: 'auto', maxHeight: 200,
                marginTop: 8, textAlign: 'left', whiteSpace: 'pre-wrap'
              }}>
                {this.state.error?.toString()}
                {'\n\n'}
                {this.state.errorInfo?.componentStack}
              </pre>
            </details>
          )}
        </div>
      );
    }
    return this.props.children;
  }
}

// Inline wrapper for individual sections
export function SafeSection({ children, label }) {
  return (
    <ErrorBoundary label={label}>
      {children}
    </ErrorBoundary>
  );
}

/**
 * dsh-opencode-go-usage — browser half. Hand-built client bundle in the
 * `window.__ModuleLoader__.load({ id, factory })` format the web shell loads
 * at /plugins/<id>/client.js (no build step required: the host serves this
 * file verbatim and the factory only needs the shell's `react` seeds).
 *
 * Surfaces:
 *   - a sidebar entry row (plain DOM, self-healing like the ssh/task-board
 *     entries) toggling the panel;
 *   - a React panel mounted in the center conversation column showing the
 *     three OpenCode Go usage windows (rolling / weekly / monthly) as
 *     progress bars, with refresh, error, and loading states;
 *   - cross-plugin panel eviction via the shared `dsh-panel-activate` event
 *     and the `data-dsh-*-active` html attributes.
 *
 * Failure policy: DOM mounting problems are logged, never thrown — the web
 * shell fails the whole boot when a plugin apply throws, and an external
 * plugin must not take the GUI down.
 */
window.__ModuleLoader__.load({
  id: '@dsh-ltctfer/dsh-opencode-go-usage',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const { createRoot } = require('react-dom/client');

    // ---------------------------------------------------------- constants
    /** Panel name broadcast on the cross-plugin activation event. */
    const PANEL_NAME = 'opencode';
    /** Stable data attribute identifying the injected sidebar entry row. */
    const ENTRY_SELECTOR = '[data-dsh-ocg-entry]';
    /** Stable data attribute identifying the injected panel container. */
    const VIEW_SELECTOR = '[data-dsh-ocg-view]';
    /** The activation attribute on <html> controlling panel visibility. */
    const ACTIVE_ATTR = 'data-dsh-ocg-active';
    /** Activation attributes of sibling panels (single-occupant center column). */
    const OTHER_ACTIVE_ATTRS = ['data-dsh-ssh-active', 'data-dsh-taskboard-active'];
    /** Cross-plugin activation event; detail is the activating panel name. */
    const ACTIVATE_EVENT = 'dsh-panel-activate';
    /** Host route carrying the usage JSON (spelled identically in lib/routes.js). */
    const USAGE_API = '/api/dsh-opencode-go-usage/usage';
    /** Windows of the usage payload, in display order. */
    const WINDOWS = ['rolling', 'weekly', 'monthly'];
    /** Display titles per window. */
    const WINDOW_TITLES = { rolling: '滚动 5 小时', weekly: '每周', monthly: '每月' };

    // ---------------------------------------------------------------- css
    const CSS_TAG_ID = '@dsh-ltctfer/dsh-opencode-go-usage/panel.css';
    const css = '[data-pane=conversation]{position:relative}[data-dsh-ocg-view]{z-index:5;display:none;position:absolute;inset:0;flex-direction:column}'
      + 'html[data-dsh-ocg-active]:not([data-dsh-ssh-active]):not([data-dsh-taskboard-active]) [data-dsh-ocg-view]{display:flex}'
      + 'html[data-dsh-ocg-active]:not([data-dsh-ssh-active]):not([data-dsh-taskboard-active]) [data-pane=conversation]>:not([data-dsh-ocg-view]){display:none}'
      + '.ocgEntry{width:100%;height:32px;color:var(--dsw-alias-label-secondary,#9ca3af);cursor:pointer;white-space:nowrap;background:transparent;border:none;border-radius:8px;align-items:center;gap:8px;padding:0 12px;font-size:13px;display:flex}'
      + '.ocgEntry:hover{background:var(--dsw-specific-sidebar-nav-item-hover,rgba(128,128,128,.12));color:var(--dsw-alias-label-primary,#e5e7eb)}'
      + '.ocgEntry[data-active]{background:var(--dsw-specific-sidebar-nav-item-active,rgba(128,128,128,.2));color:var(--dsw-alias-label-primary,#e5e7eb);font-weight:600}'
      + '.ocgEntryIcon{flex:none;justify-content:center;align-items:center;display:inline-flex}'
      + '.ocgEntryLabel{text-overflow:ellipsis;overflow:hidden}'
      + '[data-dsh-frame][data-sidebar-collapsed] .ocgEntry{justify-content:center;width:100%;padding:0}'
      + '[data-dsh-frame][data-sidebar-collapsed] .ocgEntryLabel{display:none}'
      + '.ocgPanel{background:var(--dsw-alias-bg-base,#111318);min-width:0;height:100%;min-height:0;color:var(--dsw-alias-label-primary,#e5e7eb);font-family:var(--dsw-font-family,system-ui,sans-serif);flex-direction:column;gap:10px;padding:14px 16px 16px;overflow:hidden}'
      + '.ocgHeader{flex:none;align-items:center;gap:10px;display:flex}'
      + '.ocgHeaderLeft{align-items:center;gap:8px;flex:1;min-width:0;display:flex}'
      + '.ocgTitle{color:var(--dsw-alias-label-primary,#e5e7eb);white-space:nowrap;margin:0;font-size:16px;font-weight:700}'
      + '.ocgUpdated{color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11.5px;white-space:nowrap}'
      + '.ocgHeaderRight{align-items:center;gap:8px;display:flex}'
      + '.ocgRefresh{width:26px;height:26px;color:var(--dsw-alias-label-secondary,#9ca3af);cursor:pointer;background:transparent;border:none;border-radius:6px;justify-content:center;align-items:center;padding:0;font-size:14px;display:inline-flex}'
      + '.ocgRefresh:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12));color:var(--dsw-alias-label-primary,#e5e7eb)}'
      + '.ocgRefresh:disabled{opacity:.5;cursor:default}'
      + '.ocgCards{flex-direction:column;gap:10px;flex:1;min-height:0;display:flex;overflow-y:auto}'
      + '.ocgCard{background:var(--dsw-alias-bg-layer-2,#1a1d23);border:1px solid var(--dsw-alias-border-l1,#2a2e37);border-radius:10px;flex-direction:column;gap:8px;padding:12px 14px;display:flex}'
      + '.ocgCardHead{align-items:baseline;justify-content:space-between;gap:10px;display:flex}'
      + '.ocgCardTitle{color:var(--dsw-alias-label-secondary,#9ca3af);font-size:12.5px;font-weight:600}'
      + '.ocgCardPercent{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1}'
      + '.ocgCardPercent[data-level=ok]{color:var(--dsw-alias-state-success-primary,#22c55e)}'
      + '.ocgCardPercent[data-level=warn]{color:var(--dsw-alias-state-warn-primary,#f59e0b)}'
      + '.ocgCardPercent[data-level=error]{color:var(--dsw-alias-state-error-primary,#ef4444)}'
      + '.ocgCardPercent[data-level=none]{color:var(--dsw-alias-label-tertiary,#6b7280)}'
      + '.ocgTrack{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.15));border-radius:999px;height:8px;overflow:hidden}'
      + '.ocgBar{border-radius:999px;height:100%;transition:width .25s ease}'
      + '.ocgBar[data-level=ok]{background:var(--dsw-alias-state-success-primary,#22c55e)}'
      + '.ocgBar[data-level=warn]{background:var(--dsw-alias-state-warn-primary,#f59e0b)}'
      + '.ocgBar[data-level=error]{background:var(--dsw-alias-state-error-primary,#ef4444)}'
      + '.ocgBar[data-level=none]{background:var(--dsw-alias-label-tertiary,#6b7280)}'
      + '.ocgMeta{flex-wrap:wrap;align-items:center;gap:6px 12px;color:var(--dsw-alias-label-secondary,#9ca3af);font-size:12px;display:flex}'
      + '.ocgMuted{color:var(--dsw-alias-label-tertiary,#6b7280)}'
      + '.ocgStatus{white-space:nowrap}'
      + '.ocgStatus[data-status=ok]{color:var(--dsw-alias-state-success-primary,#22c55e)}'
      + '.ocgState{flex:1;flex-direction:column;justify-content:center;align-items:center;gap:10px;color:var(--dsw-alias-label-tertiary,#6b7280);text-align:center;padding:24px 12px;font-size:12.5px;display:flex}'
      + '.ocgBanner{border:1px solid var(--dsw-alias-state-error-primary,#ef4444);color:var(--dsw-alias-state-error-primary,#ef4444);overflow-wrap:anywhere;border-radius:8px;padding:8px 12px;font-size:12.5px;line-height:1.5}'
      + '.ocgGhost{color:var(--dsw-alias-label-primary,#e5e7eb);border:1px solid var(--dsw-alias-border-l2,#3a3f4a);cursor:pointer;white-space:nowrap;background:transparent;border-radius:8px;padding:5px 12px;font-size:12px}'
      + '.ocgGhost:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}'
      + '.ocgFooter{flex:none;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11px;line-height:1.5}'
      + '.ocgSpinner{border:2px solid var(--dsw-alias-state-business-primary,#3b82f6);border-top-color:transparent;border-radius:50%;flex:none;width:12px;height:12px;animation:.8s linear infinite ocgSpin;display:inline-block}'
      + '@keyframes ocgSpin{to{transform:rotate(360deg)}}';
    if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css=' + JSON.stringify(CSS_TAG_ID) + ']') === null) {
      const tag = document.createElement('style');
      tag.dataset.plugin = '@dsh-ltctfer/dsh-opencode-go-usage';
      tag.dataset.pluginCss = CSS_TAG_ID;
      tag.textContent = css;
      document.head.appendChild(tag);
    }

    // ---------------------------------------------------------- controller
    /** Tiny panel state holder with subscribe support (no React involvement). */
    class PanelController {
      constructor() {
        this.state = { panelOpen: false };
        this.listeners = new Set();
      }
      getSnapshot() {
        return this.state;
      }
      subscribe(listener) {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
      }
      setState(patch) {
        this.state = { ...this.state, ...patch };
        for (const listener of this.listeners) listener();
      }
      toggle() {
        this.setState({ panelOpen: !this.state.panelOpen });
      }
      open() {
        this.setState({ panelOpen: true });
      }
      close() {
        this.setState({ panelOpen: false });
      }
    }

    // ---------------------------------------------------------------- api
    /** Fetch the usage payload from the host route. */
    async function apiFetchUsage() {
      const response = await fetch(USAGE_API, { cache: 'no-store' });
      let body = null;
      try {
        body = await response.json();
      } catch (error) {
        // non-JSON body — handled below via the generic message
      }
      if (!response.ok || body === null || body.success !== true) {
        const message = body !== null && typeof body.error === 'string' ? body.error : 'HTTP ' + response.status;
        throw new Error(message);
      }
      return body;
    }

    // ------------------------------------------------------ sidebar entry
    /** Inline icon: a gauge (matches the shell's 16px nav-icon look). */
    const ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 10.5a5 5 0 1 1 9 0"/><path d="M8 10.5V7.2"/><path d="M8 10.5h.01"/></svg>';

    /** Find the sidebar shell root element, or undefined while not yet mounted. */
    function sidebarRoot() {
      const column = document.querySelector('[data-pane="sidebar"], [class*="sidebarCol"]');
      if (column === null) return undefined;
      const logoOwner = column.querySelector('[class*="logoRow"]')?.parentElement;
      return logoOwner ?? (column.firstElementChild ?? undefined);
    }

    /** The New Session button: nested in the logo row on current shells, a direct child on legacy shells. */
    function newSessionButton(root) {
      const nested = root.querySelector('button[class*="newSession"]');
      if (nested !== null) return nested;
      for (const child of root.children) {
        if (child.tagName === 'BUTTON') return child;
      }
      return undefined;
    }

    /** Build the entry row (a detached button; insert once the shell is up). */
    function createEntry(controller) {
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.dataset.dshOcgEntry = '';
      entry.className = 'ocgEntry';
      entry.setAttribute('aria-label', 'OpenCode Go 用量');
      entry.setAttribute('title', 'OpenCode Go 套餐用量');
      entry.innerHTML = '<span class="ocgEntryIcon">' + ICON + '</span><span class="ocgEntryLabel">用量</span>';
      entry.addEventListener('click', () => { controller.toggle(); });
      return entry;
    }

    /** Re-insert the entry after the whole plugin-entry family block. */
    function placeEntry(root, entry) {
      const button = newSessionButton(root);
      if (button === undefined) return false;
      if (entry.parentElement !== root) {
        const row = button.closest('[class*="logoRow"]');
        const base = (row !== null && row.parentElement === root) ? row : button;
        const family = Array.from(root.children).filter(
          (el) => el instanceof HTMLElement && el.matches('[data-dsh-taskboard-entry], [data-dsh-ssh-entry], [data-dsh-ocg-entry]'),
        );
        const anchor = family.length > 0 ? family[family.length - 1].nextElementSibling : base.nextElementSibling;
        root.insertBefore(entry, anchor);
      }
      return true;
    }

    /**
     * Mount the sidebar entry, waiting for the shell to render and self-healing
     * on later React re-renders.
     * @param controller - the panel controller the entry toggles.
     * @returns disposer removing the entry and its observers.
     */
    function mountSidebarEntry(controller) {
      const entry = createEntry(controller);
      let root;
      let placed = false;

      const tryPlace = () => {
        if (root !== undefined && !root.isConnected) {
          rootObserver.disconnect();
          root = undefined;
          placed = false;
        }
        if (placed) {
          if (document.body.contains(entry)) return;
          rootObserver.disconnect();
          root = undefined;
          placed = false;
        }
        root = root ?? sidebarRoot();
        if (root === undefined) return;
        placed = placeEntry(root, entry);
        if (placed) rootObserver.observe(root, { childList: true, subtree: true });
      };

      const waitObserver = new MutationObserver(() => { tryPlace(); });
      waitObserver.observe(document.body, { childList: true, subtree: true });

      const rootObserver = new MutationObserver(() => {
        if (root === undefined || !root.isConnected) {
          placed = false;
          tryPlace();
          return;
        }
        if (!root.contains(entry)) placed = placeEntry(root, entry);
      });

      const unsubscribe = controller.subscribe(() => {
        entry.dataset.active = controller.getSnapshot().panelOpen ? 'true' : undefined;
      });
      entry.dataset.active = controller.getSnapshot().panelOpen ? 'true' : undefined;

      tryPlace();

      return () => {
        waitObserver.disconnect();
        rootObserver.disconnect();
        unsubscribe();
        entry.remove();
      };
    }

    // ------------------------------------------------------------ panel
    /** Find the center conversation column, or undefined while not mounted. */
    function conversationColumn() {
      return document.querySelector('[data-pane="conversation"]') ?? undefined;
    }

    /**
     * Mount the panel React tree into the center column and bind its visibility
     * to the controller's panelOpen state, evicting sibling panels.
     * @param controller - the panel controller driving the view.
     * @returns disposer unmounting the tree and restoring the column.
     */
    function mountPanel(controller) {
      let root;
      let container;

      const ensure = () => {
        if (container !== undefined) {
          if (container.isConnected) return;
          root?.unmount();
          root = undefined;
          container.remove();
          container = undefined;
        }
        const column = conversationColumn();
        if (column === undefined) return;
        container = document.createElement('div');
        container.dataset.dshOcgView = '';
        container.className = 'ocgPanel';
        column.appendChild(container);
        root = createRoot(container);
        root.render(React.createElement(UsagePanel, { controller }));
      };

      const waitObserver = new MutationObserver(() => { ensure(); });
      waitObserver.observe(document.body, { childList: true, subtree: true });

      const applyActive = () => {
        if (controller.getSnapshot().panelOpen) {
          for (const attr of OTHER_ACTIVE_ATTRS) document.documentElement.removeAttribute(attr);
          document.documentElement.setAttribute(ACTIVE_ATTR, '');
          document.dispatchEvent(new CustomEvent(ACTIVATE_EVENT, { detail: PANEL_NAME }));
        } else {
          document.documentElement.removeAttribute(ACTIVE_ATTR);
        }
      };
      const onOtherActivate = (event) => {
        const detail = event.detail;
        if ((detail === 'ssh' || detail === 'taskboard') && controller.getSnapshot().panelOpen) {
          controller.close();
        }
      };
      // Jump out on sidebar context clicks: clicking a session/workspace row
      // hands the center column back to the conversation. Capture phase, so the
      // panel closes before the shell processes the click.
      const SIDEBAR_ROW_SELECTOR = '[class*="sessionRow"], [class*="projectRow"], [class*="searchResultRow"], [class*="searchResultWorkspace"], [class*="newSession"]';
      const onClickSidebarRow = (event) => {
        if (!controller.getSnapshot().panelOpen) return;
        const target = event.target;
        if (target === null) return;
        if (target.closest(SIDEBAR_ROW_SELECTOR) !== null) controller.close();
      };
      document.addEventListener('click', onClickSidebarRow, true);
      document.addEventListener(ACTIVATE_EVENT, onOtherActivate);
      const unsubscribe = controller.subscribe(applyActive);
      applyActive();
      ensure();

      return () => {
        document.removeEventListener('click', onClickSidebarRow, true);
        document.removeEventListener(ACTIVATE_EVENT, onOtherActivate);
        waitObserver.disconnect();
        unsubscribe();
        document.documentElement.removeAttribute(ACTIVE_ATTR);
        root?.unmount();
        root = undefined;
        container?.remove();
        container = undefined;
      };
    }

    // -------------------------------------------------------- React views
    const h = React.createElement;

    /** Re-render the component whenever the controller state changes. */
    function useController(controller) {
      const [, setTick] = React.useState(0);
      React.useEffect(() => controller.subscribe(() => setTick((tick) => tick + 1)), [controller]);
      return controller.getSnapshot();
    }

    /** Human duration like "2h 13m" / "3d 4h" / "45s" from a seconds count. */
    function formatDuration(seconds) {
      if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
      const total = Math.max(0, Math.round(seconds));
      if (total < 60) return total + 's';
      const minutes = Math.floor(total / 60) % 60;
      const hours = Math.floor(total / 3600) % 24;
      const days = Math.floor(total / 86400);
      if (days > 0) return days + 'd ' + hours + 'h';
      if (hours > 0) return hours + 'h ' + minutes + 'm';
      return minutes + 'm';
    }

    /** One usage window card: title, big percent, progress bar, meta line. */
    function WindowCard({ title, window }) {
      const percent = typeof window.percent === 'number' ? Math.max(0, Math.min(100, window.percent)) : null;
      const level = percent === null ? 'none' : percent >= 85 ? 'error' : percent >= 60 ? 'warn' : 'ok';
      const statusText = window.status === 'ok' ? '正常' : String(window.status ?? 'unknown');
      const resetIn = formatDuration(window.resetsInSec);
      const resetAt = typeof window.resetsAt === 'string' ? new Date(window.resetsAt).toLocaleString() : null;
      const dollars = typeof window.usageDollars === 'number' && typeof window.limitDollars === 'number'
        ? '$' + window.usageDollars + ' / $' + window.limitDollars
        : null;
      return h('div', { className: 'ocgCard' },
        h('div', { className: 'ocgCardHead' },
          h('span', { className: 'ocgCardTitle' }, title),
          h('span', { className: 'ocgCardPercent', 'data-level': level }, percent === null ? '--' : percent + '%')),
        h('div', { className: 'ocgTrack' },
          h('div', { className: 'ocgBar', 'data-level': level, style: { width: (percent ?? 0) + '%' } })),
        h('div', { className: 'ocgMeta' },
          h('span', { className: 'ocgStatus', 'data-status': window.status }, statusText),
          resetIn !== null ? h('span', null, resetIn + ' 后重置') : null,
          resetAt !== null ? h('span', { className: 'ocgMuted' }, resetAt) : null,
          dollars !== null ? h('span', { className: 'ocgMuted' }, dollars) : null),
      );
    }

    /** The usage panel: header (title/refresh), three window cards, footer. */
    function UsagePanel({ controller }) {
      const snapshot = useController(controller);
      const active = snapshot.panelOpen;
      const [data, setData] = React.useState(null);
      const [loading, setLoading] = React.useState(false);
      const [error, setError] = React.useState(null);
      const [updatedAt, setUpdatedAt] = React.useState(null);

      const refresh = React.useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
          const body = await apiFetchUsage();
          setData(body);
          setUpdatedAt(new Date());
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
          setData(null);
        } finally {
          setLoading(false);
        }
      }, []);

      // Refresh whenever the panel becomes active (and on first mount while open).
      React.useEffect(() => {
        if (active) refresh();
      }, [active, refresh]);

      const header = h('div', { className: 'ocgHeader' },
        h('div', { className: 'ocgHeaderLeft' },
          h('span', { className: 'ocgTitle' }, 'OpenCode Go 用量'),
          updatedAt !== null ? h('span', { className: 'ocgUpdated' }, '更新于 ' + updatedAt.toLocaleTimeString()) : null),
        h('div', { className: 'ocgHeaderRight' },
          loading ? h('span', { className: 'ocgSpinner' }) : null,
          h('button', { type: 'button', className: 'ocgRefresh', title: '刷新', onClick: refresh, disabled: loading }, '⟳'),
          h('button', { type: 'button', className: 'ocgRefresh', title: '关闭面板', 'aria-label': '关闭面板', onClick: () => controller.close() }, '✕')),
      );

      let body;
      if (loading && data === null) {
        body = h('div', { className: 'ocgState' }, '查询中…');
      } else if (error !== null) {
        body = h('div', { className: 'ocgState' },
          h('div', { className: 'ocgBanner' }, error),
          h('button', { type: 'button', className: 'ocgGhost', onClick: refresh }, '重试'));
      } else if (data !== null) {
        body = h('div', { className: 'ocgCards' },
          ...WINDOWS.map((key) => h(WindowCard, { key, title: WINDOW_TITLES[key], window: data[key] })),
          h('div', { className: 'ocgFooter' },
            'key 来源：' + (data.source ?? 'unknown'),
            ' · 数据来自 opencode.ai 官方 API，仅查询不消耗额度'),
        );
      } else {
        body = h('div', { className: 'ocgState' }, '暂无数据');
      }

      return h('div', { className: 'ocgPanel' }, header, body);
    }

    // ------------------------------------------------------------- entry
    /** Required services (none: this surface only uses ctx.effect). */
    const inject = [];

    /**
     * Mount the sidebar entry and the usage panel.
     * @param ctx - client root context.
     */
    function apply(ctx) {
      const controller = new PanelController();
      const disposers = [];
      try {
        disposers.push(mountSidebarEntry(controller));
        disposers.push(mountPanel(controller));
      } catch (error) {
        // DOM failures degrade the panel, never the GUI.
        console.warn('[dsh-opencode-go-usage] mount failed:', error);
      }
      ctx.effect(() => () => {
        for (const dispose of disposers.splice(0)) dispose();
      }, 'dsh-opencode-go-usage: ui mounts');
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});

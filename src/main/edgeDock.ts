import { BrowserWindow, screen } from 'electron';

export type DockEdge = 'none' | 'left' | 'right' | 'top';

export interface DockState {
  edge: DockEdge;
  collapsed: boolean;
}

const SNAP_THRESHOLD = 18;
const PEEK_SIZE = 10;
const COLLAPSE_DELAY_MS = 380;
const POLL_INTERVAL_MS = 120;

export class EdgeDockController {
  private win: BrowserWindow;
  private enabled: boolean;
  private edge: DockEdge = 'none';
  private collapsed = false;
  private leaveTimestamp: number | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private animating = false;
  private expandedBounds: Electron.Rectangle | null = null;

  constructor(win: BrowserWindow, enabled: boolean) {
    this.win = win;
    this.enabled = enabled;
    this.bindEvents();
    this.startPolling();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled && this.collapsed) {
      this.expand();
    }
    if (!enabled) {
      this.edge = 'none';
      this.emitState();
    } else {
      this.detectEdge();
    }
  }

  public getState(): DockState {
    return { edge: this.edge, collapsed: this.collapsed };
  }

  public forceExpand(): void {
    if (this.collapsed) {
      this.expand();
    }
  }

  public destroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private bindEvents(): void {
    this.win.on('moved', () => {
      if (this.animating || this.collapsed) return;
      this.detectEdge();
    });

    this.win.on('resized', () => {
      if (this.animating || this.collapsed) return;
      this.expandedBounds = this.win.getBounds();
      this.detectEdge();
    });
  }

  private detectEdge(): void {
    if (!this.enabled || this.win.isDestroyed()) return;
    const bounds = this.win.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const wa = display.workArea;

    let nextEdge: DockEdge = 'none';
    if (bounds.x <= wa.x + SNAP_THRESHOLD) {
      nextEdge = 'left';
    } else if (bounds.x + bounds.width >= wa.x + wa.width - SNAP_THRESHOLD) {
      nextEdge = 'right';
    } else if (bounds.y <= wa.y + SNAP_THRESHOLD) {
      nextEdge = 'top';
    }

    if (nextEdge !== this.edge) {
      this.edge = nextEdge;
      this.leaveTimestamp = null;
      this.emitState();
    }

    if (nextEdge !== 'none') {
      this.expandedBounds = { ...bounds };
    }
  }

  private startPolling(): void {
    this.pollTimer = setInterval(() => {
      if (!this.enabled || this.edge === 'none' || this.win.isDestroyed() || !this.win.isVisible()) {
        return;
      }
      if (this.animating) return;

      const cursor = screen.getCursorScreenPoint();
      const bounds = this.win.getBounds();
      const pad = this.collapsed ? 6 : 12;

      const inside =
        cursor.x >= bounds.x - pad &&
        cursor.x <= bounds.x + bounds.width + pad &&
        cursor.y >= bounds.y - pad &&
        cursor.y <= bounds.y + bounds.height + pad;

      if (this.collapsed) {
        if (inside) {
          this.expand();
        }
      } else {
        if (inside) {
          this.leaveTimestamp = null;
        } else {
          if (this.leaveTimestamp === null) {
            this.leaveTimestamp = Date.now();
          } else if (Date.now() - this.leaveTimestamp >= COLLAPSE_DELAY_MS) {
            this.collapse();
          }
        }
      }
    }, POLL_INTERVAL_MS);
  }

  private collapse(): void {
    if (this.collapsed || this.edge === 'none' || this.win.isDestroyed()) return;
    const bounds = this.win.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const wa = display.workArea;
    this.expandedBounds = { ...bounds };

    let targetX = bounds.x;
    let targetY = bounds.y;

    if (this.edge === 'left') {
      targetX = wa.x - bounds.width + PEEK_SIZE;
    } else if (this.edge === 'right') {
      targetX = wa.x + wa.width - PEEK_SIZE;
    } else if (this.edge === 'top') {
      targetY = wa.y - bounds.height + PEEK_SIZE;
    }

    this.animateTo(targetX, targetY, () => {
      this.collapsed = true;
      this.emitState();
    });
  }

  private expand(): void {
    if (!this.collapsed || this.win.isDestroyed()) return;
    const bounds = this.win.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const wa = display.workArea;

    let targetX = this.expandedBounds ? this.expandedBounds.x : bounds.x;
    let targetY = this.expandedBounds ? this.expandedBounds.y : bounds.y;

    if (this.edge === 'left') {
      targetX = wa.x;
    } else if (this.edge === 'right') {
      targetX = wa.x + wa.width - bounds.width;
    } else if (this.edge === 'top') {
      targetY = wa.y;
    }

    this.collapsed = false;
    this.leaveTimestamp = null;
    this.emitState();
    this.animateTo(targetX, targetY);
  }

  private animateTo(targetX: number, targetY: number, onDone?: () => void): void {
    if (this.win.isDestroyed()) return;
    const start = this.win.getBounds();
    const steps = 6;
    let step = 0;
    this.animating = true;

    const timer = setInterval(() => {
      if (this.win.isDestroyed()) {
        clearInterval(timer);
        this.animating = false;
        return;
      }
      step++;
      const t = step / steps;
      const ease = 1 - Math.pow(1 - t, 3);
      const nextX = Math.round(start.x + (targetX - start.x) * ease);
      const nextY = Math.round(start.y + (targetY - start.y) * ease);
      this.win.setPosition(nextX, nextY, false);

      if (step >= steps) {
        clearInterval(timer);
        this.animating = false;
        onDone?.();
      }
    }, 14);
  }

  private emitState(): void {
    if (!this.win.isDestroyed()) {
      this.win.webContents.send('window:dock-state', this.getState());
    }
  }
}

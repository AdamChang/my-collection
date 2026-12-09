import { Injectable, computed, inject, signal, untracked } from '@angular/core';
import {
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationSkipped,
  NavigationStart,
  Router,
} from '@angular/router';

/** 短請求不值得閃一下進度條，那比不顯示更像壞掉。 */
const INDICATOR_DELAY_MS = 200;

/**
 * 全站載入狀態：in-flight 請求計數（由 loading.interceptor 驅動）加上路由導航中。
 * 導航要另外算，因為 lazy chunk 下載不經過 HttpClient——冷快取時使用者會停在原頁
 * 好幾秒卻看不到任何指示。
 */
@Injectable({ providedIn: 'root' })
export class LoadingService {
  private readonly pending = signal(0);
  private readonly navigating = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** 是否有請求在飛。立即反應，不含延遲。 */
  readonly isBusy = computed(() => this.pending() > 0);

  /** 指示器是否該顯示。忙碌或導航超過 INDICATOR_DELAY_MS 才為 true。 */
  readonly showIndicator = signal(false);

  constructor() {
    inject(Router).events.subscribe((event) => {
      if (event instanceof NavigationStart) {
        this.setNavigating(true);
      } else if (
        event instanceof NavigationEnd ||
        event instanceof NavigationCancel ||
        event instanceof NavigationError ||
        event instanceof NavigationSkipped
      ) {
        this.setNavigating(false);
      }
    });
  }

  /**
   * untracked 不是最佳化：請求常在 effect 裡發出，若計數器在這裡被反應式讀取，
   * 呼叫端的 effect 就會相依於它，而下一行的寫入立刻讓那個 effect 變髒——
   * 重跑、取消原請求、再發一次，無限迴圈。計數的讀取永遠不該建立相依。
   */
  start(): void {
    this.update(() => this.pending.set(untracked(this.pending) + 1));
  }

  stop(): void {
    // 夾在 0 以上：多餘的 stop() 若讓計數變負，之後的指示器就再也不會消失。
    this.update(() => this.pending.set(Math.max(0, untracked(this.pending) - 1)));
  }

  private setNavigating(value: boolean): void {
    this.update(() => this.navigating.set(value));
  }

  /** 只在「閒置 ↔ 活動」切換時動計時器，活動中的增減不重設延遲。 */
  private update(change: () => void): void {
    const wasActive = this.isActive();
    change();
    const isActive = this.isActive();

    if (!wasActive && isActive) {
      this.timer = setTimeout(() => this.showIndicator.set(true), INDICATOR_DELAY_MS);
    } else if (wasActive && !isActive) {
      this.cancelTimer();
      this.showIndicator.set(false);
    }
  }

  private isActive(): boolean {
    return untracked(this.pending) > 0 || untracked(this.navigating);
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

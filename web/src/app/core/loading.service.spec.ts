import { TestBed } from '@angular/core/testing';
import {
  Event,
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
} from '@angular/router';
import { Subject } from 'rxjs';
import { LoadingService } from './loading.service';

describe('LoadingService', () => {
  let events: Subject<Event>;
  let loading: LoadingService;

  beforeEach(() => {
    jasmine.clock().install();
    events = new Subject<Event>();
    TestBed.configureTestingModule({
      providers: [{ provide: Router, useValue: { events } }],
    });
    loading = TestBed.inject(LoadingService);
  });

  afterEach(() => jasmine.clock().uninstall());

  /** lazy chunk 下載不經過 HttpClient；沒有這段，冷快取時使用者停在原頁卻看不到指示。 */
  it('shows the indicator while a navigation lasts longer than the delay', () => {
    events.next(new NavigationStart(1, '/'));
    jasmine.clock().tick(200);

    expect(loading.showIndicator()).toBe(true);

    events.next(new NavigationEnd(1, '/', '/'));
    expect(loading.showIndicator()).toBe(false);
  });

  it('does not flash the indicator for a navigation shorter than the delay', () => {
    events.next(new NavigationStart(1, '/'));
    jasmine.clock().tick(150);
    events.next(new NavigationEnd(1, '/', '/'));
    jasmine.clock().tick(100);

    expect(loading.showIndicator()).toBe(false);
  });

  it('hides the indicator when the navigation is cancelled', () => {
    events.next(new NavigationStart(1, '/'));
    jasmine.clock().tick(200);
    events.next(new NavigationCancel(1, '/', 'guard', NavigationCancellationCode.GuardRejected));

    expect(loading.showIndicator()).toBe(false);
  });

  it('hides the indicator when the navigation fails', () => {
    events.next(new NavigationStart(1, '/'));
    jasmine.clock().tick(200);
    events.next(new NavigationError(1, '/', new Error('chunk load failed')));

    expect(loading.showIndicator()).toBe(false);
  });

  /** 頁面一切過去就開始抓資料：指示器要撐到主要資料回來，中間不可熄滅再亮起。 */
  it('stays visible from navigation through the page data request', () => {
    events.next(new NavigationStart(1, '/'));
    jasmine.clock().tick(200);
    loading.start();
    events.next(new NavigationEnd(1, '/', '/'));

    expect(loading.showIndicator()).toBe(true);

    loading.stop();
    expect(loading.showIndicator()).toBe(false);
  });

  it('stays visible while a navigation is still running after requests finish', () => {
    loading.start();
    events.next(new NavigationStart(1, '/'));
    jasmine.clock().tick(200);
    loading.stop();

    expect(loading.showIndicator()).toBe(true);

    events.next(new NavigationEnd(1, '/', '/'));
    expect(loading.showIndicator()).toBe(false);
  });
});

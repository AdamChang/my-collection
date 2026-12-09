import { HttpContextToken, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { finalize } from 'rxjs';
import { LoadingService } from './loading.service';

/**
 * 唯一的例外：私有圖片（AuthenticatedMediaDirective）。
 * 指示器要在頁面主要資料到齊時就收掉；精選頁動輒上百張圖，若計入，指示器會一路掛到
 * 最後一張圖回來，比不顯示更像卡住。判斷在 start() 之前完成，不呼叫 start() 就不需要
 * stop()，所以這個例外不會帶來計數漏歸零的風險。不要拿它排除其他請求。
 */
export const SKIP_LOADING_INDICATOR = new HttpContextToken<boolean>(() => false);

/**
 * 除 SKIP_LOADING_INDICATOR 外計數所有 HTTP 請求——一般端點的例外清單只會製造計數
 * 漏歸零的風險，而漏歸零的徵狀（指示器永遠不消失）比多顯示一次嚴重得多。
 *
 * 註冊在 authInterceptor 之前，因此 401 觸發的換發與重送都涵蓋在同一次計數內。
 * finalize 同時覆蓋成功、失敗與取消訂閱三條路徑。
 */
export const loadingInterceptor: HttpInterceptorFn = (request, next) => {
  if (request.context.get(SKIP_LOADING_INDICATOR)) {
    return next(request);
  }

  const loading = inject(LoadingService);

  loading.start();

  return next(request).pipe(finalize(() => loading.stop()));
};

import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BridgeRouter } from '../core/BridgeRouter';

interface HarmonyJsProxy {
  postMessage: (rawJson: string) => void;
}

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private router: BridgeRouter | null = null;

  private jsProxy: HarmonyJsProxy = {
    postMessage: (rawJson: string): void => {
      this.router?.handleIncoming(rawJson);
    },
  };

  aboutToAppear(): void {
    const ctx = getContext(this) as common.UIAbilityContext;
    this.router = new BridgeRouter(ctx, (payload: Record<string, Object>) => {
      const json = JSON.stringify(payload)
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r');
      try {
        this.controller.runJavaScript(`window.__wylHarmonyReceive && window.__wylHarmonyReceive('${json}')`);
      } catch {
        // ignore if WebView is being destroyed
      }
    });
  }

  aboutToDisappear(): void {
    this.router?.closeAll();
  }

  build() {
    Column() {
      Web({ src: $rawfile('web/index.html'), controller: this.controller })
        .width('100%')
        .height('100%')
        .backgroundColor('#0e131b')
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(true)
        .javaScriptProxy({
          object: this.jsProxy,
          name: 'WylHarmony',
          methodList: ['postMessage'],
          controller: this.controller,
        })
        .onLoadIntercept((event) => {
          const url = event.data.getRequestUrl();
          // Strict security boundary: only load bundled rawfile assets
          return !(url.startsWith('resource://rawfile/') || url.startsWith('file://'));
        })
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#0e131b')
  }
}

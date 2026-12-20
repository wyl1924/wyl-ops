import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { KeyboardAvoidMode, window } from '@kit.ArkUI';

export default class EntryAbility extends UIAbility {
  onCreate(_want: Want, _launchParam: AbilityConstant.LaunchParam): void {}

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index', (err) => {
      if (err.code) return;
      const mainWin = windowStage.getMainWindowSync();
      mainWin.setWindowBackgroundColor('#0e131b');
      mainWin.setWindowSystemBarProperties({
        statusBarColor: '#0e131b',
        statusBarContentColor: '#e6edf6',
        navigationBarColor: '#0e131b',
        navigationBarContentColor: '#e6edf6',
      });
      // Ensure WYL Ops 9-key softkey bar stays right above HarmonyOS IME when keyboard opens
      mainWin.getUIContext().setKeyboardAvoidMode(KeyboardAvoidMode.RESIZE);
    });
  }
}

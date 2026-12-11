/**
 * App entry. Installs a last-resort handler for fatal JavaScript errors
 * before anything else loads, then hands over to Expo Router.
 *
 * In a release build a fatal error during startup aborts the app (and
 * expo-updates' error recovery turns it into a native crash with no message
 * on the phone). Instead, release builds show the error in a native alert
 * so it can be read and reported. Development keeps React Native's red box.
 * TestFlight build 2 crashed this way on launch while Expo Go (even with
 * --no-dev) ran fine (T-0595).
 */
if (!__DEV__ && global.ErrorUtils) {
  const { Alert } = require('react-native');
  const previous = global.ErrorUtils.getGlobalHandler();
  let shown = false;
  global.ErrorUtils.setGlobalHandler((error, isFatal) => {
    if (!isFatal) {
      previous?.(error, isFatal);
      return;
    }
    if (shown) return;
    shown = true;
    const message = error && error.message ? error.message : String(error);
    const stack = error && error.stack ? String(error.stack).split('\n').slice(0, 8).join('\n') : '';
    Alert.alert('Made Of hit a problem starting', `${message}\n\n${stack}`.slice(0, 1500));
  });
}

require('expo-router/entry');

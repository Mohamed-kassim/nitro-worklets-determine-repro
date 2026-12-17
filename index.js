// Nitro first, like any app that imports a Nitro library (Unistyles, MMKV, ...)
// before Skia. Worklets asks the custom serializers in the order they registered.
import 'react-native-nitro-modules';
import '@shopify/react-native-skia';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);

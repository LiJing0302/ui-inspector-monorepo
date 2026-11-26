/** Minimal host integration. Mount this in an actual RN 0.81 app after native installation. */
import React from 'react';
import { Text, View } from 'react-native';
import { AcceptanceDevTools, createAcceptanceClient } from 'react-native-ui-acceptance';

const acceptance = createAcceptanceClient({ appName: '海尔商城' });
export default function ExampleApp() {
  return <View style={{ flex: 1 }}>
    <Text>待验收页面</Text>
    {__DEV__ && <AcceptanceDevTools client={acceptance} />}
  </View>;
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, PanResponder, Platform, Pressable, SafeAreaView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { clampFloatingPosition, initialFloatingPosition, type FloatingSize, type FloatingPoint } from './floatingPosition';
import type { AcceptanceClient, AcceptanceClientStage } from './AcceptanceClient';
import { AcceptanceError, errorMessage } from './errors';
import { nativeAddressStorage, type AcceptanceAddressStorage } from './addressStorage';
export type { AcceptanceAddressStorage } from './addressStorage';

export interface AcceptanceDevToolsProps {
  client: AcceptanceClient;
  addressStorage?: AcceptanceAddressStorage;
}
const labels: Record<AcceptanceClientStage, string> = { idle: '上传当前页面', connecting: '正在连接 Mac…', capturing: '正在采集…', uploading: '正在上传…' };
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

/** Optional development UI. Apps with their own debug menu can call client.upload directly. */
export function AcceptanceDevTools({ client, addressStorage }: AcceptanceDevToolsProps): React.ReactElement | null {
  const storage = addressStorage ?? nativeAddressStorage;
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [address, setAddress] = useState(client.getAddress());
  const [stage, setStage] = useState<AcceptanceClientStage>(client.getStage());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const addressReady = useRef<Promise<void>>(Promise.resolve());
  const addressTouched = useRef(false);
  const [position, setPosition] = useState<FloatingPoint | null>(null);
  const bounds = useRef<FloatingSize>({ width: 0, height: 0 });
  const buttonSize = useRef<FloatingSize>({ width: 0, height: 0 });
  const positionRef = useRef<FloatingPoint | null>(null);
  const dragStart = useRef<FloatingPoint>({ x: 0, y: 0 });
  const setFloatingPosition = (next: FloatingPoint) => {
    positionRef.current = next;
    setPosition(next);
  };
  const updatePosition = () => {
    if (!bounds.current.width || !bounds.current.height || !buttonSize.current.width || !buttonSize.current.height) return;
    setFloatingPosition(positionRef.current
      ? clampFloatingPosition(positionRef.current, bounds.current, buttonSize.current)
      : initialFloatingPosition(bounds.current, buttonSize.current));
  };
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_event, gesture) => !busyRef.current && (Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6),
    onPanResponderGrant: () => { dragStart.current = positionRef.current ?? { x: 0, y: 0 }; },
    onPanResponderMove: (_event, gesture) => {
      setFloatingPosition(clampFloatingPosition({ x: dragStart.current.x + gesture.dx, y: dragStart.current.y + gesture.dy }, bounds.current, buttonSize.current));
    },
    onPanResponderTerminationRequest: () => false,
  }), []);
  useEffect(() => client.subscribe(setStage), [client]);
  useEffect(() => {
    if (!client.enabled) return;
    let active = true;
    addressReady.current = storage.get().then(value => {
      if (active && value && !client.getAddress() && !addressTouched.current) {
        try { client.setAddress(value); setAddress(value); }
        catch { setMessage('已保存的 Mac 地址无效，请重新配置'); }
      }
    }).catch(() => { if (active) setMessage('无法读取已保存的 Mac 地址'); });
    return () => { active = false; };
  }, [client, storage]);
  if (!client.enabled) return null;

  const upload = async (saveAddress = false) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage('');
    try {
      await addressReady.current;
      if (saveAddress) {
        if (!address.trim()) throw new AcceptanceError('ADDRESS_REQUIRED', '请填写 Mac 无线地址');
        client.setAddress(address);
        await storage.set(address.trim());
      }
      await client.upload({
        beforeCapture: async () => { setHidden(true); await nextFrame(); },
        afterCapture: () => setHidden(false),
      });
      setOpen(false);
      setMessage('上传成功');
    } catch (error) {
      if (error instanceof AcceptanceError && error.code === 'ADDRESS_REQUIRED') setOpen(true);
      setMessage(errorMessage(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  return <>
    <SafeAreaView testID="react-native-ui-acceptance.dev-tools" pointerEvents="box-none" style={styles.safeArea}>
      <View pointerEvents="box-none" style={styles.safeContent} onLayout={event => {
        bounds.current = event.nativeEvent.layout;
        updatePosition();
      }}>
        {!hidden && <View pointerEvents="box-none" {...pan.panHandlers} style={[styles.floating, position ? { left: position.x, top: position.y } : styles.measuring]}>
          {!open && !!message && <View pointerEvents="none" style={styles.messageAnchor}><Text accessibilityLiveRegion="polite" style={styles.floatingMessage}>{message}</Text></View>}
          <View style={styles.floatingActions} onLayout={event => { buttonSize.current = event.nativeEvent.layout; updatePosition(); }}>
            <Pressable accessibilityRole="button" accessibilityLabel="配置 Mac 无线地址" accessibilityHint="点击打开设置，拖动可调整按钮位置"
              disabled={busy} onPress={() => { setMessage(''); setOpen(true); }} style={[styles.settings, busy && styles.disabled]}>
              <Text style={styles.settingsText}>设置</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="验收上传" accessibilityHint="点击上传当前页面，拖动可调整按钮位置"
              disabled={busy} onPress={() => void upload()} style={[styles.launch, busy && styles.disabled]}>
              <Text style={styles.launchText}>{busy ? labels[stage] : '验收上传'}</Text>
            </Pressable>
          </View>
        </View>}
      </View>
    </SafeAreaView>
    <Modal visible={open && !hidden} transparent animationType="none" onRequestClose={() => { if (!busy) setOpen(false); }}>
      <View style={styles.backdrop}><View style={styles.panel}>
        <Text style={styles.title}>UI 验收</Text>
        <Text style={styles.caption}>{client.appName} · App</Text>
        <Text style={styles.label}>Mac 无线地址</Text>
        <TextInput accessibilityLabel="Mac 无线地址" value={address} onChangeText={value => { addressTouched.current = true; setAddress(value); }} autoCapitalize="none" autoCorrect={false} editable={!busy} placeholder="例如 192.168.1.5" style={styles.input} />
        <Text style={styles.hint}>请先在 Mac 打开需求；无线连接需网络互通。含密钥的连接串仅本次有效。</Text>
        {!!message && <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>}
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => setOpen(false)} style={styles.secondary}><Text>关闭</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void upload(true)} style={[styles.primary, busy && styles.disabled]}><Text style={styles.launchText}>{labels[stage]}</Text></Pressable>
        </View>
      </View></View>
    </Modal>
  </>;
}
const styles = StyleSheet.create({
  safeArea: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 9999, elevation: 10,
    ...(Platform.OS === 'android' ? { paddingTop: StatusBar.currentHeight ?? 24, paddingBottom: 48, paddingHorizontal: 16 } : {}) },
  safeContent: { flex: 1 },
  floating: { position: 'absolute', zIndex: 9999 },
  measuring: { opacity: 0 },
  messageAnchor: { position: 'absolute', bottom: '100%', right: 0, width: 200, alignItems: 'flex-end', paddingBottom: 6 },
  floatingMessage: { color: '#fff', backgroundColor: '#344054', overflow: 'hidden', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 },
  floatingActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  settings: { backgroundColor: '#fff', paddingHorizontal: 10, paddingVertical: 9, borderRadius: 20, borderWidth: 1, borderColor: '#d0d5dd' },
  settingsText: { color: '#344054', fontSize: 12 },
  launch: { backgroundColor: '#2867ec', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 24 },
  launchText: { color: '#fff', fontWeight: '600' },
  backdrop: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.4)' },
  panel: { borderRadius: 16, padding: 20, backgroundColor: '#fff' },
  title: { fontSize: 18, fontWeight: '700', color: '#1b2433' },
  caption: { color: '#667085', marginTop: 4 },
  label: { color: '#1b2433', marginTop: 18, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: '#cfd5df', borderRadius: 8, padding: 10, color: '#1b2433' },
  hint: { color: '#667085', marginTop: 8, lineHeight: 19, fontSize: 12 },
  message: { color: '#475467', marginTop: 12 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 20 },
  secondary: { paddingVertical: 10, paddingHorizontal: 16 },
  primary: { backgroundColor: '#2867ec', borderRadius: 8, paddingVertical: 10, paddingHorizontal: 16 },
  disabled: { opacity: 0.55 },
});

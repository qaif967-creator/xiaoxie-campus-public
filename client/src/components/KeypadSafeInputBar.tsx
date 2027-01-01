import { useRef } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ScalePressable } from './Motion';
import { useScreenSafeArea } from '../navigation/useScreenSafeArea';
import { colors, font, radius, shadows } from '../theme/tokens';

export interface KeypadSafeInputBarProps {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  onAttach?: () => void;
  isStreaming?: boolean;
  onStop?: () => void;
}

export function KeypadSafeInputBar({
  value,
  onChangeText,
  onSend,
  onAttach,
  isStreaming = false,
  onStop,
}: KeypadSafeInputBarProps) {
  const inputRef = useRef<TextInput>(null);
  const canSend = value.trim().length > 0;
  const { bottomPad } = useScreenSafeArea();

  return (
    <View style={[styles.container, { paddingBottom: 12 + bottomPad }]}>
      <Pressable
        testID="assistant-composer"
        accessible={false}
        onPress={() => inputRef.current?.focus()}
        style={styles.composer}
      >
        {onAttach ? (
          <ScalePressable
            testID="assistant-attach"
            accessibilityRole="button"
            accessibilityLabel="发送 PDF / PPT 到资料库"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 6 }}
            scaleTo={0.9}
            onPress={onAttach}
            style={styles.attachButton}
            pressedStyle={styles.pressed}
          >
            <Ionicons name="attach-outline" size={21} color={colors.brandInk} />
          </ScalePressable>
        ) : null}
        <TextInput
          ref={inputRef}
          testID="assistant-input"
          value={value}
          onChangeText={onChangeText}
          multiline
          accessibilityLabel="输入你的问题"
          style={styles.input}
        />

        {isStreaming ? (
          <ScalePressable
            testID="assistant-stop"
            accessibilityRole="button"
            accessibilityLabel="停止生成"
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
            scaleTo={0.9}
            onPress={onStop}
            style={[styles.actionButton, styles.stopButton]}
            pressedStyle={styles.pressed}
          >
            <Ionicons name="stop" size={16} color={colors.textInverse} />
          </ScalePressable>
        ) : (
          <ScalePressable
            testID="assistant-send"
            accessibilityRole="button"
            accessibilityLabel="发送"
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
            scaleTo={0.9}
            onPress={() => {
              if (canSend) {
                onSend();
              } else {
                inputRef.current?.focus();
              }
            }}
            style={[
              styles.actionButton,
              !canSend && styles.actionButtonMuted,
            ]}
            pressedStyle={canSend ? styles.pressed : undefined}
          >
            <Ionicons name="paper-plane" size={17} color={colors.textInverse} />
          </ScalePressable>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'transparent',
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 12,
  },
  composer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.inputBar,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 5,
    minHeight: 50,
    ...shadows.soft,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    maxHeight: 112,
    borderWidth: 0,
    backgroundColor: 'transparent',
    paddingHorizontal: 6,
    paddingVertical: 8,
    marginRight: 6,
    textAlign: 'left',
    textAlignVertical: 'center',
    fontSize: 15,
    lineHeight: 22,
    fontWeight: font.body.fontWeight,
    color: colors.textPrimary,
  },
  attachButton: {
    width: 36,
    height: 38,
    marginRight: 2,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButton: {
    width: 38,
    height: 38,
    borderRadius: 14,
    flexShrink: 0,
    backgroundColor: colors.brandInk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonMuted: {
    opacity: 0.42,
  },
  stopButton: {
    backgroundColor: colors.brandSeal,
  },
  pressed: {
    opacity: 0.85,
  },
});

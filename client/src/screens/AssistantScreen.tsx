import { useEffect, useRef, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type CompositeNavigationProp, type RouteProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { askAssistantStream, type ChatHistoryItem } from '../assistant/assistantBrain';
import {
  buildMultiTurnHistory,
  clearChatHistory,
  loadChatHistory,
  saveChatHistory,
} from '../assistant/chatHistoryStore';
import type { AssistantCard } from '../assistant/localAnswer';
import {
  buildProactiveBriefing,
  loadReadNoticeTitles,
} from '../assistant/proactiveFeed';
import {
  addTodo,
  loadTodos,
  parseTodoIntentFromChat,
  type UserTodoItem,
} from '../assistant/todoStore';
import { KeypadSafeInputBar } from '../components/KeypadSafeInputBar';
import {
  FadeSlideIn,
  ScalePressable,
  TypingPulse,
} from '../components/Motion';
import { UnifiedTopBar } from '../components/UnifiedTopBar';
import { getByoApiKey, getByoConfig } from '../net/byoGateway';
import { secureStoreAdapter } from '../net/secureStoreAdapter';
import { SETTINGS_ROUTE_NAME } from '../navigation/navConfig';
import type { MainTabParamList, RootStackParamList } from '../navigation/RootNavigator';
import {
  loadPushPrefs,
  sendImmediateLocalNotice,
  syncScheduledNotifications,
} from '../notifications/dailyNotifier';
import { useAppSession } from '../state/AppSessionContext';
import { colors, font, layout, radius, shadows, space } from '../theme/tokens';

const QUICK_PROMPTS = [
  '这周有哪些课',
  '我还差多少学分毕业',
  '挂科重修怎么规定',
  '最近有什么考试',
] as const;

type AssistantNavProp = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, 'assistant'>,
  NativeStackNavigationProp<RootStackParamList>
>;

const serifFontFamily = Platform.select({
  ios: 'Songti SC',
  android: 'serif',
  web: '"Songti SC", "STSong", "SimSun", "Noto Serif SC", Georgia, serif',
  default: 'serif',
});

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  card?: AssistantCard;
  pending?: boolean;
  reasoning?: boolean;
  source?: string;
}

function renderNumbers(text: string, isBold: boolean) {
  const parts = text.split(/(\d+(?:\.\d+)?%?)/g);
  return parts.map((p, i) =>
    /^\d/.test(p) ? (
      <Text key={i} style={[styles.redPenNumber, isBold && styles.boldText]}>
        {p}
      </Text>
    ) : (
      <Text key={i} style={isBold ? styles.boldText : undefined}>
        {p}
      </Text>
    ),
  );
}

/** 解析轻量 Markdown（清理 ###、- / * 列表符、行内反引号），保留 **加粗** 与数字朱砂红高亮。 */
function RedPenText({ text, baseStyle }: { text: string; baseStyle: object }) {
  const normalized = (text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
      if (heading) return `**${heading[1].trim()}**`;
      const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
      if (bullet) return `• ${bullet[1].trim()}`;
      return line;
    })
    .join('\n')
    .replace(/`([^`]+)`/g, '$1');
  const segments = normalized.split(/(\*\*[^*]+\*\*)/g);
  return (
    <Text style={baseStyle}>
      {segments.map((seg, idx) => {
        if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
          return <Text key={idx}>{renderNumbers(seg.slice(2, -2), true)}</Text>;
        }
        return <Text key={idx}>{renderNumbers(seg.replace(/\*{2,}/g, ''), false)}</Text>;
      })}
    </Text>
  );
}

function AssistantCardView({
  card,
  fallbackText,
}: {
  card: AssistantCard;
  fallbackText: string;
}) {
  switch (card.type) {
    case 'credit': {
      const { summary } = card;
      const ratio =
        summary.required > 0
          ? Math.max(0, Math.min(1, summary.earned / summary.required))
          : 0;
      const widthPercent = `${(ratio * 100).toFixed(2)}%` as `${number}%`;
      return (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>学业进度</Text>
          <Text style={styles.creditHeadline}>
            <Text style={styles.creditBigNumber}>{summary.earned}</Text>
            <Text style={styles.cardMeta}>{` / ${summary.required} 学分`}</Text>
          </Text>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: widthPercent }]} />
          </View>
          <View style={styles.creditGapRow}>
            <Text style={styles.creditGapSeal}>{`还差 ${summary.gapByModule} 学分`}</Text>
            <Text style={styles.cardMeta}>{`净差额 ${summary.netDiff} 学分`}</Text>
          </View>
          <Text style={styles.cardMeta}>{`官方 GPA ${summary.officialGpa}`}</Text>
        </View>
      );
    }

    case 'timetable': {
      return (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{`${card.dayLabel}课表`}</Text>
          {card.items.length === 0 ? (
            <Text style={styles.cardMeta}>没有课</Text>
          ) : (
            <View style={styles.cardRowList}>
              {card.items.map((it, idx) => {
                const roomTeacher = [it.room, it.teacher].filter(Boolean).join(' · ');
                return (
                  <View
                    key={`${it.weekdayText}-${it.periodText}-${it.name}-${idx}`}
                    style={[styles.timetableRow, idx > 0 && styles.rowDivider]}
                  >
                    <Text style={styles.timetableTime}>
                      {`${it.weekdayText} ${it.periodText}`}
                    </Text>
                    <Text style={styles.timetableCourse}>{it.name}</Text>
                    <Text style={styles.timetableRight}>{roomTeacher}</Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      );
    }

    case 'exam': {
      return (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>近期考试</Text>
          {card.items.length === 0 ? (
            <Text style={styles.cardMeta}>暂未查到考试安排</Text>
          ) : (
            <View style={styles.cardRowList}>
              {card.items.map((item, idx) => (
                <View
                  key={`${item.courseName}-${item.timeText}-${idx}`}
                  style={[styles.examRow, idx > 0 && styles.rowDivider]}
                >
                  <View style={styles.examTopLine}>
                    <Text style={styles.examCourse}>{item.courseName}</Text>
                    <Text style={styles.cardMeta}>{item.timeText}</Text>
                  </View>
                  <View style={styles.examSubLine}>
                    <Text style={styles.cardMeta}>{item.room}</Text>
                    <Text
                      style={[
                        styles.cardMeta,
                        item.daysLeft <= 3 && styles.sealStrongText,
                      ]}
                    >
                      {`${item.daysLeft} 天后`}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      );
    }

    case 'empty_room': {
      return (
        <View testID="empty-room-card" style={styles.card}>
          <Text style={styles.cardTitle}>{`${card.building} · ${card.periodText}`}</Text>
          {card.rooms.length > 0 ? (
            <View style={styles.roomList}>
              {card.rooms.map((room, idx) => (
                <Text key={`${room}-${idx}`} style={styles.roomName}>
                  {room}
                </Text>
              ))}
            </View>
          ) : (
            <Text style={styles.cardMeta}>
              {card.lastImportAt === null
                ? '尚未导入：登录教务并完成同步后才能提供教室名单。'
                : '该时段暂无空教室记录。'}
            </Text>
          )}
          <Text style={styles.cardMeta}>
            {card.lastImportAt ? `数据更新于 ${card.lastImportAt}` : '尚未导入'}
          </Text>
        </View>
      );
    }

    case 'notice': {
      return (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>校园通知</Text>
          {card.items.length === 0 ? (
            <Text style={styles.cardMeta}>暂无最新通知</Text>
          ) : (
            <View style={styles.cardRowList}>
              {card.items.map((item, idx) => (
                <View
                  key={`${item.title}-${item.published}-${idx}`}
                  style={[styles.noticeRow, idx > 0 && styles.rowDivider]}
                >
                  <Text style={styles.cardBodyText}>{item.title}</Text>
                  <Text style={styles.cardMeta}>{`${item.source} · ${item.published}`}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      );
    }

    case 'kb': {
      return (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>制度条文</Text>
          {card.hits.length === 0 ? (
            <Text style={styles.cardMeta}>未命中相关条文</Text>
          ) : (
            <View style={styles.cardRowList}>
              {card.hits.map((hit, idx) => {
                const snippet =
                  hit.text.length > 120 ? `${hit.text.slice(0, 120)}…` : hit.text;
                return (
                  <View
                    key={`${hit.title}-${hit.articleNo}-${idx}`}
                    style={[styles.kbRow, idx > 0 && styles.rowDivider]}
                  >
                    <View style={styles.kbHeaderLine}>
                      <Text style={styles.kbDocTitle}>{hit.title}</Text>
                      {hit.articleNo ? (
                        <Text style={styles.kbArticleNo}>{hit.articleNo}</Text>
                      ) : null}
                    </View>
                    <Text style={styles.kbSnippet}>{snippet}</Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      );
    }

    case 'text': {
      return (
        <View style={styles.card}>
          <Text style={styles.cardBodyText}>{card.content ?? fallbackText}</Text>
        </View>
      );
    }
  }
}

export function AssistantScreen() {
  const navigation = useNavigation<AssistantNavProp>();
  const route = useRoute<RouteProp<MainTabParamList, 'assistant'>>();
  const { state, dispatch } = useAppSession();
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [sendSeq, setSendSeq] = useState(0);

  const [todos, setTodos] = useState<UserTodoItem[]>([]);
  const [readTitles, setReadTitles] = useState<string[]>([]);
  const lastHandledNonceRef = useRef<number | null>(null);

  const scrollRef = useRef<ScrollView>(null);
  const msgSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const activeMsgIdRef = useRef<string | null>(null);
  const lastScrollAtRef = useRef(0);
  const viewportHRef = useRef(0);
  const contentHRef = useRef(0);
  const messagesCountRef = useRef(0);
  messagesCountRef.current = messages.length;
  const historyHydratedRef = useRef(false);
  const streamQueueRef = useRef('');
  const streamTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopStreamPumper = (flushToMsgId?: string) => {
    if (streamTimerRef.current) {
      clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    const leftover = streamQueueRef.current;
    streamQueueRef.current = '';
    if (flushToMsgId && leftover) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === flushToMsgId
            ? { ...m, text: (m.pending ? '' : m.text) + leftover, pending: false, reasoning: false }
            : m,
        ),
      );
    }
  };

  const startStreamPumper = (targetId: string) => {
    if (streamTimerRef.current) return;
    streamTimerRef.current = setInterval(() => {
      const q = streamQueueRef.current;
      if (!q) {
        if (streamTimerRef.current) {
          clearInterval(streamTimerRef.current);
          streamTimerRef.current = null;
        }
        return;
      }
      const step = Math.max(2, Math.min(8, Math.ceil(q.length / 8)));
      const slice = q.slice(0, step);
      streamQueueRef.current = q.slice(step);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === targetId
            ? { ...m, text: (m.pending ? '' : m.text) + slice, pending: false, reasoning: false }
            : m,
        ),
      );
      const now = Date.now();
      if (now - lastScrollAtRef.current > 100) {
        lastScrollAtRef.current = now;
        scrollRef.current?.scrollToEnd({ animated: false });
      }
    }, 20);
  };

  const keyboardVisible = state.keyboardVisible;
  const prevKbRef = useRef(false);

  useEffect(() => {
    const wasVisible = prevKbRef.current;
    prevKbRef.current = keyboardVisible;
    if (keyboardVisible !== wasVisible && messagesCountRef.current > 0) {
      requestAnimationFrame(() => {
        scrollRef.current?.scrollToEnd({ animated: false });
      });
    }
  }, [keyboardVisible]);

  useEffect(() => {
    let active = true;
    (async () => {
      const [loadedTodos, loadedReads, loadedChat] = await Promise.all([
        loadTodos(),
        loadReadNoticeTitles(secureStoreAdapter),
        loadChatHistory(),
      ]);
      if (!active) return;
      setTodos(loadedTodos);
      setReadTitles(loadedReads);
      if (loadedChat.length > 0) {
        setMessages((prev) => (prev.length > 0 ? prev : loadedChat));
      }
      historyHydratedRef.current = true;
      const prefs = await loadPushPrefs(secureStoreAdapter);
      const initBriefing = buildProactiveBriefing(loadedTodos, loadedReads);
      void syncScheduledNotifications(initBriefing, prefs);
    })();
    return () => {
      active = false;
    };
  }, []);

  // 对话内容本地持久化（流式结束后落盘，退出重启不丢上下文）
  useEffect(() => {
    if (!historyHydratedRef.current || isStreaming) return;
    void saveChatHistory(messages);
  }, [messages, isStreaming]);

  useEffect(() => {
    if (sendSeq === 0) return;
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [sendSeq]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopStreamPumper();
    };
  }, []);

  const draft = state.draftByTab.assistant;

  const resyncPushAfterTodos = async (nextTodos: UserTodoItem[]) => {
    const prefs = await loadPushPrefs(secureStoreAdapter);
    const nextBriefing = buildProactiveBriefing(nextTodos, readTitles);
    await syncScheduledNotifications(nextBriefing, prefs);
  };

  const handleClearChat = () => {
    if (isStreaming) {
      handleStopStream();
    }
    setMessages([]);
    void clearChatHistory();
  };

  useEffect(() => {
    const params = route.params;
    if (!params?.nonce || lastHandledNonceRef.current === params.nonce) return;
    lastHandledNonceRef.current = params.nonce;
    if (params.autoPrompt) {
      void handleSendText(params.autoPrompt);
    }
  }, [route.params]);

  const handleStopStream = () => {
    stopStreamPumper();
    const controller = abortRef.current;
    if (controller) {
      controller.abort();
      abortRef.current = null;
    }
    const targetId = activeMsgIdRef.current;
    if (targetId) {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== targetId) return m;
          const base = m.pending ? '' : m.text;
          const suffix = base.endsWith('（已停止生成）') ? '' : '（已停止生成）';
          return { ...m, text: `${base}${suffix}`, pending: false, reasoning: false, source: 'ai' };
        }),
      );
      activeMsgIdRef.current = null;
    }
    setIsStreaming(false);
  };

  const handleSendText = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isStreaming) {
      return;
    }

    // 识别「提醒我…」「加个待办…」等轻量待办指令
    const todoIntent = parseTodoIntentFromChat(trimmed);
    if (todoIntent) {
      dispatch({ type: 'CLEAR_DRAFT', tab: 'assistant' });
      const created = await addTodo(todoIntent);
      const nextTodos = [created, ...todos];
      setTodos(nextTodos);
      void resyncPushAfterTodos(nextTodos);
      void sendImmediateLocalNotice(
        '小獬 · 已记下待办',
        created.dueText ? `${created.title}（${created.dueText}）` : created.title,
      );
      const seq = (msgSeqRef.current += 1);
      const baseId = `${Date.now()}-${seq}`;
      const replyText = created.dueText
        ? `好，已帮你记下待办：「${created.title}」（${created.dueText}），到点前会提醒你。`
        : `好，已帮你记下待办：「${created.title}」。`;
      setMessages((prev) => [
        ...prev,
        { id: `${baseId}-u`, role: 'user', text: trimmed },
        { id: `${baseId}-a`, role: 'assistant', text: replyText, source: 'local' },
      ]);
      setSendSeq((n) => n + 1);
      return;
    }

    const historySnapshot: ChatHistoryItem[] = buildMultiTurnHistory(messages, 10);

    const seq = (msgSeqRef.current += 1);
    const baseId = `${Date.now()}-${seq}`;
    const userId = `${baseId}-u`;
    const pendingId = `${baseId}-a`;

    const controller = new AbortController();
    abortRef.current = controller;
    activeMsgIdRef.current = pendingId;
    setIsStreaming(true);

    setMessages((prev) => [
      ...prev,
      { id: userId, role: 'user', text: trimmed },
      { id: pendingId, role: 'assistant', text: '', pending: true, reasoning: false },
    ]);
    setSendSeq((n) => n + 1);
    dispatch({ type: 'CLEAR_DRAFT', tab: 'assistant' });

    const scrollIfDue = () => {
      const now = Date.now();
      if (now - lastScrollAtRef.current > 120) {
        lastScrollAtRef.current = now;
        scrollRef.current?.scrollToEnd({ animated: false });
      }
    };

    try {
      let gateway: { baseUrl: string; apiKey: string; model: string } | undefined;
      try {
        const cfg = await getByoConfig(secureStoreAdapter);
        const key = await getByoApiKey(secureStoreAdapter);
        if (cfg && key) {
          gateway = { baseUrl: cfg.baseUrl, apiKey: key, model: cfg.model };
        }
      } catch {
        gateway = undefined;
      }

      const reply = await askAssistantStream(trimmed, {
        gateway,
        history: historySnapshot,
        signal: controller.signal,
        onReasoning: () => {
          if (controller.signal.aborted) return;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === pendingId && m.pending && !m.reasoning ? { ...m, reasoning: true } : m,
            ),
          );
        },
        onCard: (card) => {
          if (controller.signal.aborted) return;
          setMessages((prev) =>
            prev.map((m) => (m.id === pendingId ? { ...m, card } : m)),
          );
          scrollIfDue();
        },
        onDelta: (chunk) => {
          if (controller.signal.aborted) return;
          streamQueueRef.current += chunk;
          startStreamPumper(pendingId);
        },
      });

      if (controller.signal.aborted || reply.aborted) {
        stopStreamPumper();
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== pendingId) return m;
            const base = m.pending ? reply.text : m.text;
            const suffix = base.endsWith('（已停止生成）') ? '' : '（已停止生成）';
            return { ...m, text: `${base}${suffix}`, pending: false, reasoning: false, source: 'ai' };
          }),
        );
      } else {
        stopStreamPumper(pendingId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === pendingId
              ? {
                  ...m,
                  text: reply.text || m.text,
                  card: reply.card ?? m.card,
                  pending: false,
                  reasoning: false,
                  source: reply.source,
                }
              : m,
          ),
        );
      }
      scrollRef.current?.scrollToEnd({ animated: false });
    } catch {
      if (!controller.signal.aborted) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === pendingId
              ? {
                  ...m,
                  text: 'AI 服务暂时连不上，请稍后重试。',
                  pending: false,
                  reasoning: false,
                  source: 'fallback',
                }
              : m,
          ),
        );
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      if (activeMsgIdRef.current === pendingId) {
        activeMsgIdRef.current = null;
      }
      setIsStreaming(false);
    }
  };

  return (
    <View testID="screen-assistant" style={styles.outer}>
      <View style={styles.column}>
        <UnifiedTopBar onPressSettings={() => navigation.navigate(SETTINGS_ROUTE_NAME)} />

        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            messages.length === 0 && styles.scrollContentCentered,
          ]}
          keyboardShouldPersistTaps="handled"
          removeClippedSubviews={false}
          overScrollMode="never"
          onLayout={(e) => {
            viewportHRef.current = e.nativeEvent.layout.height;
          }}
          onContentSizeChange={(_w, h) => {
            contentHRef.current = h;
          }}
        >
          {messages.length === 0 ? (
            <View testID="assistant-welcome" style={styles.welcomeBox}>
              <Text style={styles.welcomeTitle}>你好，我是小獬</Text>
              <Text style={styles.welcomeSub}>课表、考试、成绩与校规，直接问我</Text>
              <View style={styles.quickPromptGrid}>
                {QUICK_PROMPTS.map((prompt, idx) => (
                  <ScalePressable
                    key={prompt}
                    testID={`assistant-quick-${idx}`}
                    accessibilityRole="button"
                    accessibilityLabel={prompt}
                    onPress={() => void handleSendText(prompt)}
                    style={styles.quickChip}
                    scaleTo={0.97}
                  >
                    <Text style={styles.quickChipText}>{prompt}</Text>
                  </ScalePressable>
                ))}
              </View>
            </View>
          ) : (
            <View style={styles.messageList}>
              <View style={styles.chatToolbarRow}>
                <ScalePressable
                  testID="chat-clear-btn"
                  accessibilityRole="button"
                  accessibilityLabel="清空对话"
                  onPress={handleClearChat}
                  style={styles.chatClearBtn}
                >
                  <Ionicons name="trash-outline" size={13} color={colors.textSecondary} />
                  <Text style={styles.chatClearText}>清空对话</Text>
                </ScalePressable>
              </View>
              {messages.map((msg, idx) =>
                msg.role === 'user' ? (
                  <FadeSlideIn key={msg.id} offsetY={6} duration={180}>
                    <View testID={`msg-${idx}`} style={[styles.bubble, styles.userBubble]}>
                      <Text style={styles.userBubbleText}>{msg.text}</Text>
                    </View>
                  </FadeSlideIn>
                ) : (
                  <FadeSlideIn key={msg.id} offsetY={6} duration={200}>
                    <View testID={`msg-${idx}`} style={styles.assistantReply}>
                      {msg.card ? (
                        <AssistantCardView card={msg.card} fallbackText={msg.text} />
                      ) : null}
                      {msg.pending ? (
                        <TypingPulse
                          color={colors.brandInk}
                          label={msg.reasoning ? '小獬正在思考…' : undefined}
                        />
                      ) : msg.text ? (
                        !msg.card || msg.source === 'ai' ? (
                          <RedPenText
                            text={msg.text}
                            baseStyle={
                              msg.card ? styles.assistantReplyAfterCard : styles.assistantReplyText
                            }
                          />
                        ) : null
                      ) : null}
                    </View>
                  </FadeSlideIn>
                ),
              )}
            </View>
          )}
        </ScrollView>

        <KeypadSafeInputBar
          value={draft}
          onChangeText={(text) => dispatch({ type: 'SET_DRAFT', tab: 'assistant', text })}
          isStreaming={isStreaming}
          onStop={handleStopStream}
          onSend={() => {
            void handleSendText(draft);
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    backgroundColor: colors.bgSubtle,
  },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    backgroundColor: colors.bgPage,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 16,
  },
  importNoticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    paddingHorizontal: 14,
    paddingVertical: 9,
    marginBottom: 10,
    ...shadows.card,
  },
  importNoticeCardError: {
    backgroundColor: colors.brandInkSoft,
    borderColor: colors.brandSeal,
  },
  importNoticeText: {
    ...font.caption,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textSecondary,
    flex: 1,
  },
  importNoticeTextError: {
    color: colors.brandInkDeep,
  },
  importNoticeClose: {
    fontSize: 16,
    lineHeight: 18,
    color: colors.textMuted,
    paddingHorizontal: 2,
  },
  briefingCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    paddingHorizontal: 14,
    paddingVertical: 11,
    ...shadows.card,
  },
  briefingOuterAnimating: {
    overflow: 'hidden',
  },
  briefingOuterCollapsed: {
    display: 'none',
    height: 0,
    overflow: 'hidden',
  },
  briefingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 28,
    gap: 8,
  },
  briefingHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
  },
  briefingDot: {
    width: 6,
    height: 6,
    borderRadius: radius.dot,
    backgroundColor: colors.brandSeal,
  },
  briefingTitle: {
    fontFamily: serifFontFamily,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  unreadBadge: {
    backgroundColor: colors.brandInkSoft,
    borderRadius: radius.badge,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  unreadBadgeText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    color: colors.brandInk,
  },
  briefingSummaryLine: {
    fontSize: 12.5,
    color: colors.textMuted,
    marginLeft: 2,
    flexShrink: 1,
  },
  briefingBody: {
    marginTop: 10,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: '#ECEEE9',
    paddingTop: 10,
  },
  briefingSection: {
    gap: 7,
  },
  briefingSecLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  briefingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 9,
    backgroundColor: colors.bgPage,
    borderRadius: radius.control,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  briefingRowInner: {
    width: '100%',
    minWidth: 0,
    overflow: 'hidden',
    justifyContent: 'flex-start',
    gap: 9,
  },
  briefingPill: {
    backgroundColor: colors.brandInkSoft,
    borderRadius: radius.badge,
    paddingHorizontal: 7,
    paddingVertical: 3,
    flexShrink: 0,
  },
  briefingPillText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    color: colors.brandInk,
  },
  briefingRowText: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    gap: 1,
  },
  briefingItemTitle: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  briefingItemMeta: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.textMuted,
  },
  briefingTodoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  addTodoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.brandInkSoft,
    borderRadius: radius.badge,
    paddingHorizontal: 8,
    paddingVertical: 4,
    minHeight: 28,
  },
  addTodoBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.brandInk,
  },
  addTodoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  todoInput: {
    flex: 1,
    minHeight: 38,
    backgroundColor: colors.bgPage,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.control,
    paddingHorizontal: 10,
    fontSize: 13.5,
    color: colors.textPrimary,
  },
  todoSaveBtn: {
    backgroundColor: colors.brandInk,
    borderRadius: radius.control,
    paddingHorizontal: 12,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todoSaveText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textInverse,
  },
  briefingEmptyText: {
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textMuted,
  },
  todoItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingVertical: 2,
  },
  todoCheckHit: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 30,
  },
  todoItemText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.textPrimary,
  },
  todoItemDone: {
    textDecorationLine: 'line-through',
    color: colors.textMuted,
  },
  todoDelBtn: {
    padding: 4,
  },
  markReadText: {
    fontSize: 12,
    color: colors.brandInk,
    fontWeight: '600',
  },
  noticeQuickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 8,
    paddingVertical: 4,
  },
  noticeQuickRowInner: {
    width: '100%',
    minWidth: 0,
    overflow: 'hidden',
    justifyContent: 'flex-start',
    gap: 8,
  },
  msgDot: {
    width: 6,
    height: 6,
    borderRadius: radius.dot,
    backgroundColor: colors.brandSeal,
    flexShrink: 0,
  },
  msgDotRead: {
    backgroundColor: colors.borderHairline,
  },
  primaryButton: {
    backgroundColor: colors.brandInk,
    borderRadius: radius.control,
    paddingHorizontal: 14,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    ...font.button,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textInverse,
  },
  secondaryButton: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.brandInk,
    borderRadius: radius.control,
    paddingHorizontal: 14,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    ...font.button,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.brandInk,
  },
  pressed: {
    opacity: 0.82,
  },
  messageList: {
    marginTop: 14,
    gap: 12,
  },
  bubble: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '82%',
    backgroundColor: colors.brandInk,
    ...radius.bubbleUser,
    ...shadows.card,
  },
  assistantReply: {
    alignSelf: 'stretch',
    paddingVertical: 2,
    gap: 8,
  },
  userBubbleText: {
    ...font.body,
    fontSize: 15,
    lineHeight: 22,
    color: colors.textInverse,
  },
  assistantReplyText: {
    ...font.body,
    fontSize: 15,
    lineHeight: 24,
    color: colors.textPrimary,
  },
  assistantReplyAfterCard: {
    ...font.body,
    fontSize: 14.5,
    lineHeight: 23,
    color: colors.textPrimary,
    marginTop: 2,
  },
  redPenNumber: {
    color: colors.brandSeal,
    fontWeight: '700',
  },
  boldText: {
    fontWeight: '700',
  },
  card: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    padding: 15,
    marginTop: 4,
    gap: 6,
    ...shadows.card,
  },
  cardTitle: {
    ...font.bodyStrong,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  cardBodyText: {
    ...font.body,
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textPrimary,
  },
  cardMeta: {
    ...font.caption,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textMuted,
  },
  cardRowList: {
    gap: 6,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: '#ECEEE9',
    paddingTop: 6,
  },
  creditHeadline: {
    color: colors.textPrimary,
    paddingTop: 2,
  },
  creditBigNumber: {
    fontFamily: serifFontFamily,
    fontSize: 34,
    lineHeight: 44,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  progressTrack: {
    width: '100%',
    height: 4,
    backgroundColor: colors.bgSubtle,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {
    height: 4,
    backgroundColor: colors.brandSeal,
    borderRadius: 2,
  },
  creditGapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: 8,
  },
  creditGapSeal: {
    ...font.bodyStrong,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.brandSeal,
  },
  timetableRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  timetableTime: {
    ...font.caption,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.brandInk,
    minWidth: 74,
  },
  timetableCourse: {
    ...font.body,
    fontSize: 14,
    lineHeight: 20,
    color: colors.textPrimary,
    flex: 1,
  },
  timetableRight: {
    ...font.caption,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textMuted,
    textAlign: 'right',
    maxWidth: '34%',
  },
  examRow: {
    gap: 2,
  },
  examTopLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  examCourse: {
    ...font.bodyStrong,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textPrimary,
    flex: 1,
  },
  examSubLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sealStrongText: {
    color: colors.brandSeal,
    fontWeight: '600',
  },
  roomList: {
    gap: 4,
  },
  roomName: {
    ...font.bodyStrong,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  noticeRow: {
    gap: 2,
  },
  kbRow: {
    gap: 4,
  },
  kbHeaderLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: 6,
  },
  kbDocTitle: {
    ...font.bodyStrong,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  kbArticleNo: {
    ...font.caption,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.brandSeal,
  },
  kbSnippet: {
    ...font.cite,
    fontSize: 13.5,
    lineHeight: 23,
    color: colors.textSecondary,
  },
  clozeTip: {
    ...font.caption,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textMuted,
    marginTop: space[2],
  },
  quizCard: {
    marginTop: space[3],
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    padding: 15,
    gap: space[3],
    ...shadows.card,
  },
  clozeBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1.5,
    borderColor: colors.brandSeal,
    borderRadius: radius.badge,
    paddingHorizontal: space[2],
    paddingVertical: 2,
  },
  clozeBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: colors.brandSeal,
  },
  quizQuestion: {
    ...font.body,
    fontSize: 16,
    lineHeight: 25,
    color: colors.textPrimary,
  },
  quizInput: {
    minHeight: 44,
    backgroundColor: colors.bgPage,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.control,
    paddingHorizontal: space[3],
    fontSize: 15,
    color: colors.textPrimary,
  },
  quizBtnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[3],
  },
  quizResult: {
    ...font.bodyStrong,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
  },
  btnDisabled: {
    opacity: 0.55,
  },
  briefingStickyWrap: {
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 2,
    backgroundColor: colors.bgPage,
  },
  briefingScrollLimit: {
    maxHeight: 280,
  },
  noticeItemWrap: {
    gap: 6,
  },
  noticeDetailBox: {
    marginLeft: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radius.control,
    backgroundColor: colors.bgPage,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    gap: 8,
  },
  noticeDetailSummary: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.textSecondary,
  },
  noticeAskBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.control,
    backgroundColor: colors.brandInkSoft,
    borderWidth: 1,
    borderColor: colors.brandTintBorder,
  },
  noticeAskBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.brandSeal,
  },
  quizHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  choiceList: {
    gap: 8,
  },
  choiceOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: radius.control,
    backgroundColor: colors.bgPage,
    borderWidth: 1,
    borderColor: '#E5E7E1',
  },
  choiceOptionSelected: {
    backgroundColor: colors.brandInkSoft,
    borderColor: colors.brandSeal,
  },
  choiceOptionRight: {
    backgroundColor: '#EDF7F1',
    borderColor: colors.stateOk,
  },
  choiceOptionWrong: {
    backgroundColor: colors.brandInkSoft,
    borderColor: colors.brandSeal,
  },
  choiceKey: {
    width: 22,
    height: 22,
    borderRadius: 11,
    textAlign: 'center',
    lineHeight: 22,
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
    backgroundColor: '#E9EBE6',
    overflow: 'hidden',
  },
  choiceKeySelected: {
    color: colors.textInverse,
    backgroundColor: colors.brandSeal,
  },
  submitMultiBtn: {
    minHeight: 40,
    borderRadius: radius.control,
    backgroundColor: colors.brandSeal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitMultiBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.textInverse,
  },
  choiceKeyRight: {
    color: colors.textInverse,
    backgroundColor: colors.stateOk,
  },
  choiceKeyWrong: {
    color: colors.textInverse,
    backgroundColor: colors.brandSeal,
  },
  choiceText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: colors.textPrimary,
  },
  quizFooter: {
    gap: 8,
    paddingTop: 2,
  },
  quizExplanation: {
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.textSecondary,
  },
  docChatCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    padding: 14,
    gap: 10,
    ...shadows.card,
  },
  docChatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  docChatMetaWrap: {
    flex: 1,
    gap: 2,
  },
  docChatTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  docChatSub: {
    fontSize: 12,
    color: colors.textMuted,
  },
  docChatActions: {
    flexDirection: 'row',
    gap: 8,
  },
  docActionFlex: {
    flex: 1,
  },
  docActionBtn: {
    minHeight: 36,
    borderRadius: radius.control,
    backgroundColor: colors.bgPage,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docActionText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  docActionPrimaryBtn: {
    minHeight: 36,
    borderRadius: radius.control,
    backgroundColor: colors.brandSeal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  docActionPrimaryText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textInverse,
  },
  chatToolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingHorizontal: 2,
    marginBottom: 4,
  },
  scrollContentCentered: {
    justifyContent: 'center',
    alignItems: 'center',
    paddingBottom: 48,
  },
  welcomeBox: {
    width: '100%',
    maxWidth: 420,
    alignItems: 'center',
    paddingHorizontal: space[3],
    gap: 10,
  },
  welcomeTitle: {
    fontFamily: serifFontFamily,
    fontSize: 26,
    lineHeight: 34,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
  },
  welcomeSub: {
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: 10,
  },
  quickPromptGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    width: '100%',
  },
  quickChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    ...shadows.card,
  },
  quickChipText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  chatClearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
  },
  chatClearText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
});

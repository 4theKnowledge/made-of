import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { CombineDemo } from '@/components/welcome-demos/combine-demo';
import { HeroChain } from '@/components/welcome-demos/hero-chain';
import { LinkDemo } from '@/components/welcome-demos/link-demo';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { setSetting } from '@/lib/settings';

/**
 * First-launch welcome (D15): the web hero's line and pitch, then Link,
 * then Combine. Swipe or Next through; Skip dismisses where you are, Get
 * started opens Play. Either way it's saved and never shows again (Account
 * settings can bring it back). Rendered over the app by the root layout.
 */
export function Welcome() {
  const c = useTheme();
  const { width } = useWindowDimensions();
  const scroller = useRef<ScrollViewInstance>(null);
  const [page, setPage] = useState(0);
  const pages = PAGES.length;
  const last = page === pages - 1;

  function goTo(i: number) {
    scroller.current?.scrollTo({ x: i * width, animated: true });
    setPage(i);
  }

  function finish(openPlay: boolean) {
    setSetting('welcomeSeen', true);
    if (openPlay) router.navigate('/');
  }

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]} accessibilityViewIsModal aria-modal>
      <SafeAreaView style={styles.fill}>
        <View style={styles.top}>
          {!last && (
            <Pressable onPress={() => finish(false)} accessibilityRole="button" hitSlop={8} style={styles.skip}>
              <Text style={{ fontFamily: Fonts.medium, color: c.muted }}>Skip</Text>
            </Pressable>
          )}
        </View>

        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={(e) => {
            const i = Math.round(e.nativeEvent.contentOffset.x / Math.max(width, 1));
            if (i !== page && i >= 0 && i < pages) setPage(i);
          }}
          style={styles.fill}>
          {PAGES.map((P, i) => (
            <ScrollView
              key={i}
              style={{ width }}
              contentContainerStyle={styles.page}
              showsVerticalScrollIndicator={false}
              accessibilityElementsHidden={i !== page}
              importantForAccessibility={i === page ? 'auto' : 'no-hide-descendants'}>
              <View style={styles.column}>
                <P active={i === page} />
              </View>
            </ScrollView>
          ))}
        </ScrollView>

        <View style={styles.bottom}>
          <View style={styles.dots} accessibilityLabel={`Card ${page + 1} of ${pages}`}>
            {PAGES.map((_, i) => (
              <Pressable
                key={i}
                onPress={() => goTo(i)}
                accessibilityRole="button"
                accessibilityLabel={`Card ${i + 1}`}
                hitSlop={10}
                style={[styles.dot, { borderColor: c.ink, backgroundColor: i === page ? c.ink : 'transparent', width: i === page ? 22 : 10 }]}
              />
            ))}
          </View>
          <Pressable
            onPress={() => (last ? finish(true) : goTo(page + 1))}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primary, { backgroundColor: c.ink, borderColor: c.ink, opacity: pressed ? 0.8 : 1 }]}>
            <Text style={{ fontFamily: Fonts.bold, color: c.bg }}>{last ? 'Get started' : 'Next'}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

function HeroCard({ active }: CardProps) {
  const c = useTheme();
  return (
    <>
      <View style={styles.bleed}>
        <HeroChain active={active} />
      </View>
      <Text variant="title" style={styles.big}>
        Everything is{' '}
        <Text variant="title" style={[styles.big, { color: c.accent, fontStyle: 'italic', textDecorationLine: 'underline' }]}>
          made of
        </Text>{' '}
        something.
      </Text>
      <Text style={[styles.pitch, { color: c.muted }]}>
        Made Of turns learning how the world is built into a game. Trace anything, from the big bang to the internet.
      </Text>
    </>
  );
}

function LinkCard({ active }: CardProps) {
  const c = useTheme();
  return (
    <>
      <LinkDemo active={active} />
      <View style={styles.copy}>
        <Text variant="kicker">Game</Text>
        <Text variant="title">Link</Text>
        <Text style={[styles.pitch, { color: c.muted }]}>
          Get from one thing to another by what each is made of, in as few moves as you can. A new one every day, with a par to beat.
        </Text>
      </View>
    </>
  );
}

function CombineCard({ active }: CardProps) {
  const c = useTheme();
  return (
    <>
      <CombineDemo active={active} />
      <View style={styles.copy}>
        <Text variant="kicker">Game</Text>
        <Text variant="title">Combine</Text>
        <Text style={[styles.pitch, { color: c.muted }]}>
          Drag touching things together to make a third, and chase a high score. A daily board, plus endless themes.
        </Text>
      </View>
    </>
  );
}

interface CardProps {
  /** This card is the one on screen: its demo runs only then. */
  active: boolean;
}

const PAGES = [HeroCard, LinkCard, CombineCard];

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { height: 52, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: Spacing.four },
  skip: { minHeight: 44, minWidth: 44, paddingHorizontal: Spacing.two, alignItems: 'center', justifyContent: 'center' },
  page: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: Spacing.five, paddingVertical: Spacing.three },
  column: { width: '100%', maxWidth: 460, gap: Spacing.five },
  copy: { gap: Spacing.two },
  bleed: { marginHorizontal: -Spacing.five },
  big: { fontSize: 36, lineHeight: 42 },
  pitch: { fontFamily: Fonts.body, fontSize: 17, lineHeight: 26 },
  bottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.five,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.five,
  },
  dots: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center' },
  dot: { height: 10, borderRadius: 5, borderWidth: Border.width },
  primary: {
    minHeight: 48,
    minWidth: 140,
    paddingHorizontal: Spacing.five,
    borderWidth: Border.width,
    borderRadius: Border.radius,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

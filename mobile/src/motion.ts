import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';

export function useReducedMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let active = true;
    let receivedChange = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      receivedChange = true;
      setReduced(enabled);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (active && !receivedChange) setReduced(enabled);
    }).catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

export function useRegisterEntrance(screen: string, welcome: boolean, ready: boolean, reduced: boolean) {
  const [progress] = useState(() => new Animated.Value(1));
  const previous = useRef({ screen, welcome });

  useLayoutEffect(() => {
    const entering = previous.current.screen !== screen || (previous.current.welcome && !welcome);
    previous.current = { screen, welcome };
    if (reduced || !ready || welcome || !entering) return;

    progress.setValue(0);
    const entrance = Animated.timing(progress, {
      toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false,
    });
    entrance.start();
    return () => {
      entrance.stop();
      progress.setValue(1);
    };
  }, [progress, ready, reduced, screen, welcome]);

  return useMemo(() => ({
    heading: {
      opacity: progress.interpolate({ inputRange: [0, 0.85, 1], outputRange: [0.58, 1, 1] }),
      transform: [{ translateY: progress.interpolate({ inputRange: [0, 0.85, 1], outputRange: [8, 0, 0] }) }],
    },
    body: {
      opacity: progress.interpolate({ inputRange: [0, 0.34, 1], outputRange: [0.45, 0.45, 1] }),
      transform: [{ translateY: progress.interpolate({ inputRange: [0, 0.34, 1], outputRange: [12, 12, 0] }) }],
    },
  }), [progress]);
}

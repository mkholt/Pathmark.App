import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapGestureKeepsPageLocked } from '../apps/mobile/src/maps/map-gesture.ts';
test('pinch gesture keeps page scrolling locked until its last finger leaves', () => {
  assert.equal(mapGestureKeepsPageLocked(2), true);
  assert.equal(mapGestureKeepsPageLocked(1), true);
  assert.equal(mapGestureKeepsPageLocked(0), false);
  for (const count of [-1, NaN, Infinity, 0.5])
    assert.equal(mapGestureKeepsPageLocked(count), false);
});
test('embedded map pauses parent scrolling without taking MapLibre responder ownership', () => {
  const map = readFileSync(
    new URL('../apps/mobile/src/components/roadway-map.tsx', import.meta.url),
    'utf8',
  );
  const route = readFileSync(new URL('../apps/mobile/app/walk.tsx', import.meta.url), 'utf8');
  assert.match(route, /scrollEnabled=\{!touching\}/);
  assert.match(route, /disableScrollViewPanResponder=\{touching\}/);
  assert.match(route, /onInteractionChange=\{setTouching\}/);
  assert.match(map, /onStartShouldSetResponderCapture=\{\(\) => \{[\s\S]*?return false;/);
  assert.match(map, /onTouchEnd=/);
  assert.match(map, /onTouchCancel=/);
  assert.match(map, /state !== 'active'/);
  assert.match(map, /listener.remove\(\);[\s\S]*?onInteractionChange\?\.\(false\)/);
  assert.doesNotMatch(map, /PanResponder|stopTracking|startTracking/);
});

test('explicit SDK dragPan enables Android native parent-interception protection', () => {
  const native = readFileSync(
    new URL(
      '../node_modules/@maplibre/maplibre-react-native/android/src/main/java/org/maplibre/reactnative/components/mapview/MLRNMapView.kt',
      import.meta.url,
    ),
    'utf8',
  );
  const manager = readFileSync(
    new URL(
      '../node_modules/@maplibre/maplibre-react-native/android/src/main/java/org/maplibre/reactnative/components/mapview/MLRNMapViewManager.kt',
      import.meta.url,
    ),
    'utf8',
  );
  const map = readFileSync(
    new URL('../apps/mobile/src/components/roadway-map.tsx', import.meta.url),
    'utf8',
  );
  assert.match(native, /private var scrollEnabled: Boolean\? = null/);
  assert.match(
    native,
    /if \(result && scrollEnabled == true\) \{\s*requestDisallowInterceptTouchEvent\(true\)/,
  );
  assert.match(
    manager,
    /@ReactProp\(name = "dragPan"\)[\s\S]*?mapView.setReactScrollEnabled\(value\)/,
  );
  assert.match(map, /dragPan=\{true\}/);
  assert.match(map, /touchZoom=\{true\}/);
});

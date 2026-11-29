# React Native 프리뷰 실측

2026년 11월 27일에 첫 기준선을 측정하고, 11월 29일에 같은 사양의 호스트에서 네이티브 저장·입력·메모리를 추가 측정했다. 호스트는 Apple M4 Pro(논리 CPU 14개, RAM 48 GiB), macOS 27.2.1(26B131), Node.js 26.7.0이다. P50과 P95는 오름차순 표본에서 `ceil(n × p)` 번째 값을 사용한다. 시간은 모두 밀리초다.

## RN Web

`fixtures/react-native-web/OrderCard.preview.tsx`의 Default, Loading, Error 세 카드를 측정했다. React 19.2.0, React Native 0.82.1, React Native Web 0.21.4, Vite 6.4.6, Playwright 1.65.1의 Chromium을 사용했다. `show`는 새 프로젝트 상태 디렉터리와 새 데몬으로 시작했다. 의존성 및 브라우저 설치는 측정 전에 마쳤다. 런타임 코드는 `56cc088`에서 측정했다.

| 콜드 측정 | 1회 |
| --- | ---: |
| CLI `show` 시작부터 세 카드 응답까지 | 1,825 |
| 그중 데몬 기동 | 980 |
| 세 카드 보드 요청 | 484 |
| 첫 카드 렌더러 내부 시간 | 319 |

| 웜 측정 | 횟수 | P50 | P95 |
| --- | ---: | ---: | ---: |
| 집중 모드의 `render` CLI 응답 | 10 | 399 | 417 |
| 소스 저장부터 세 카드가 같은 새 세대로 확정될 때까지 | 10 | 398 | 526 |
| 상세 버튼 탭부터 새 이미지·트리를 담은 CLI 응답까지 | 10 | 467 | 484 |

한 worktree에서 세 카드가 준비된 직후 RSS 합계는 **801 MiB**, 독립적인 세 worktree에서 같은 보드를 연 뒤에는 **2,330 MiB**였다. 각 데몬과 하위 브라우저·번들러 프로세스의 RSS를 합산한 값으로, 공유 페이지가 중복 집계될 수 있다. Web 웜 `render`는 이 환경에서 P50 1초 및 P95 3초 목표를 충족했다.

## iOS와 Android 최초 기준선

`fixtures/react-native-bare/Shipment.preview.tsx`를 설치된 RN 0.82.1 Debug Host에서 실행했다. iOS 27.2 iPhone Duo Simulator의 주 화면은 1398 × 2034, Android API 36 ARM64 Emulator는 1080 × 2400이다. 설치·빌드가 끝난 뒤 새 데몬을 열었다. Metro 디스크 캐시는 유지했다. CLI 시간에는 이미지와 접근성 트리 수집이 포함된다.

| 측정 | iOS | Android |
| --- | ---: | ---: |
| 첫 `show` 전체, 1회 | 10,410 | 6,377 |
| 데몬 기동, 1회 | 3,221 | 2,577 |
| 첫 보드 요청, 1회 | 6,469 | 3,366 |
| 웜 `render` CLI P50 / P95, 각 5회 | 1,161 / 1,401 | 2,579 / 2,599 |
| 웜 렌더러 캡처 P50 / P95, 각 5회 | 674 / 725 | 2,156 / 2,185 |

iOS는 웜 P50 2초 목표를 충족했다. Android의 최초 5회 측정에서 UI Automator 트리를 포함한 렌더러 캡처는 P50 2,156ms였다. 실제 디바이스 빌드·설치, 웹의 임의 뷰포트, 물리 단말 성능은 이 기록의 측정 대상 밖이다.

### Android 웜 렌더 개선

같은 API 36 ARM64 AVD(`PrevueNativeFixture`, `emulator-5564`)를 한 번 부팅한 상태에서 `1878e45`와 `9d70894`를 비교했다. 설치된 Debug APK, Shipment 프리뷰, Metro 디스크 캐시를 그대로 썼다. 각 버전에서 데몬을 시작해 `show`와 `focus`를 마친 뒤 15회씩 두 번 측정했다. 전체 CLI 시간에는 매번 새 CLI 프로세스에서 실제 PNG와 접근성 트리를 담은 응답을 받기까지가 포함된다.

| 웜 렌더, 버전별 30회 | 개선 전 P50 | 개선 후 P50 | 개선 전 P95 | 개선 후 P95 |
| --- | ---: | ---: | ---: | ---: |
| 전체 `prevue rn render` CLI | 2,507 | **1,637** | 2,589 | **1,671** |
| 렌더러 내부 캡처 | 2,147 | 1,267 | 2,189 | 1,306 |

기기 명령을 따로 5회 측정했을 때 PNG 캡처 중앙값은 118ms였다. UI Automator는 전체 XML을 1,109ms에 출력했지만 프로세스 종료까지는 1,948ms가 걸렸다. 변경 후에는 같은 UI Automator가 접근성 연결을 닫고 출력하는 성공 메시지를 받은 뒤 XML을 파싱한다. 기기 임대를 반납할 때 남은 프로세스 종료를 기다린다. 전체 CLI 중앙값은 870ms(34.7%) 줄었다. [UI Automator의 종료 순서](https://android.googlesource.com/platform/frameworks/base/+/2940697c9c7d6edecc9ce1d14d9945d92139bf4e/cmds/uiautomator/cmds/uiautomator/src/com/android/commands/uiautomator/DumpCommand.java)

초기 화면, 탭, 입력, 초기화, 스크롤에서 개선 전후의 접근성 트리 전체가 일치했다. 각 상태에서 화면이 안정된 뒤 독립적으로 읽은 `adb screencap` PNG와 렌더러 PNG도 전체 바이트가 일치했다. 별도로 저장한 전후 초기 화면에서 픽셀 차이는 시스템 상태바의 y=52–79에만 있었다. [개선 전 PNG](../assets/react-native/android-warm/before.png) · [개선 후 PNG](../assets/react-native/android-warm/after.png) · [전체 트리](../assets/react-native/android-warm/tree.json) · [UI Automator 원본 XML](../assets/react-native/android-warm/uiautomator.xml) · [원시 표본과 검증값](../assets/react-native/android-warm/measurements.json)

## 기존 네이티브 앱에 삽입한 RN 화면

같은 두 기기에 설치한 Brownfield Debug 빌드에서 네이티브 헤더 아래의 RN 화면을 조작했다. 아래는 각각 한 번 측정한 전체 CLI 시간이다. 저장은 TSX 쓰기 직전부터 새 세대(3 → 4)의 PNG를 읽을 수 있을 때까지 쟀다. 이어진 문법 오류(5)와 복구(6)도 같은 세션에서 확인했다.

| 동작 | iOS | Android |
| --- | ---: | ---: |
| TSX 저장 → 변경된 PNG | 1,070 | 2,601 |
| 탭 → 새 PNG | 1,252 | 2,553 |
| 초기화 → 초기 상태 PNG | 1,059 | 2,749 |

## 11월 29일 네이티브 저장·입력 재측정

Android API 36 ARM64 에뮬레이터 `emulator-5564`를 한 번 부팅해 개선 전 `4827ebc`와 개선 후 `f56487a`를 비교했다. 같은 Debug APK, 프로젝트 경로, React Native 0.82.1, React 19.1.1 및 Metro 디스크 캐시를 사용했다. 개선 후 → 전 → 전 → 후 순서로 각 동작을 10회씩 측정해 버전당 20개 표본을 모았다. iOS 27.2 iPhone Duo Simulator에서는 개선 후 버전으로 각 동작을 10회 측정했다. iOS 입력은 시뮬레이터의 입력 연결을 다시 맺은 뒤 전체 순서를 처음부터 실행했다.

| 동작, P50 / P95 (ms) | Android 개선 전 (20회) | Android 개선 후 (20회) | iOS (10회) |
| --- | ---: | ---: | ---: |
| 웜 `render` 전체 CLI | 2,523 / 2,891 | **1,668 / 1,706** | 968 / 989 |
| 웜 렌더러 내부 캡처 | 2,152 / 2,353 | 1,285 / 1,319 | 598 / 623 |
| TSX 저장 → 새 세대의 PNG·트리 | 2,391 / 2,413 | **1,520 / 1,704** | 784 / 821 |
| 배차 버튼 탭 → PNG·트리 | 2,558 / 2,682 | 1,692 / 1,822 | 1,183 / 1,529 |
| 텍스트 입력 → PNG·트리 | 2,655 / 2,737 | 1,861 / 2,301 | 1,352 / 2,412 |
| 초기화 → PNG·트리 | 2,662 / 2,739 | 1,810 / 2,714 | 1,005 / 1,473 |
| 스크롤 → PNG·트리 | 3,037 / 3,687 | 2,189 / 3,380 | 1,582 / 1,732 |

웜 렌더의 2초 P50 목표는 두 기기에서 충족했다. Android 스크롤은 350ms 스와이프를 포함해 중앙값이 2초를 넘었고, 입력과 초기화도 P95에서는 2초를 넘었다. 각 CLI 시간은 명령 시작부터 새 PNG와 트리 경로를 받은 시점까지다. 화면에는 배차 완료, 입력 영수증, 초기화 및 경유지 위치 변화가 실제로 나타나야 한다. 저장 시간은 새로운 문구를 쓰기 직전부터 해당 세대의 응답까지다. 매번 PNG와 트리를 열었고, 문법 오류가 난 14번째 세대에서는 13번째 세대의 PNG 전체 바이트가 보존됐다. 문법을 고친 뒤 15번째 세대에서 복구 문구를 확인했다. [측정기와 재현 절차](../tests/react-native/device.md) · [각 회차의 원시 표본과 검증값](../assets/react-native/native-benchmarks-2026-11-29.json)

초기 화면·탭·입력·초기화·스크롤의 접근성 트리 전체는 두 차례 모두 개선 전후가 일치했다. 입력 직후의 화면에는 키보드가 닫히거나 스크롤이 멈추는 과정이 찍힐 수 있어, 같은 다섯 상태에서 화면이 안정된 뒤에도 비교했다. 모두 앱 영역의 픽셀 차이가 0개였고 기기 전체에서 달라진 픽셀은 상태바의 y=52–79에만 있었다. 각 버전의 각 상태에서 별도로 읽은 ADB PNG는 렌더러 PNG와 바이트가 일치했고, 독립적으로 저장한 UI Automator XML도 전체 트리와 일치했다. 개선 후 텍스트 입력 상태에서 연속 두 캡처가 달랐던 한 차례는 새 프레임에서 동일한 검사를 다시 실행해 일치를 확인했다. [개선 전 PNG](../assets/react-native/android-warm/nov29-before.png) · [개선 후 PNG](../assets/react-native/android-warm/nov29-after.png) · [두 PNG에 대응하는 초기 화면 트리](../assets/react-native/android-warm/tree.json)

### 두 작업 폴더의 기기 소유권과 메모리

동일한 배송 예제를 두 Git 작업 폴더에서 열었다. 두 번째 폴더가 사용 중인 Android 기기를 요청하자 `NATIVE_DEVICE_BUSY`를 받았고, 원래 Android 세션에서 새 PNG와 접근성 트리를 확인했다. 두 번째 폴더에서 iOS를 연 다음 Android만 종료했을 때도 iOS는 같은 세션과 세대로 새 화면을 반환했다.

| 동시에 열린 세션 | 호스트 데몬·자식 RSS 합계 (MiB) | Android 앱 PSS / RSS (MiB) | iOS 앱 RSS (MiB) |
| --- | ---: | ---: | ---: |
| Android 한 개 | 698 | 173 / 264 | — |
| Android와 iOS | 1,825 | 179 / 272 | 418 |
| Android 종료 뒤 iOS 한 개 | 1,583 | — | 420 |

각 행은 해당 시점의 스냅샷 한 번이다. 호스트 수치에는 Metro가 포함된다. 여러 프로세스가 공유하는 페이지는 각 RSS에 잡힐 수 있고 OS의 메모리 회수 시점도 달라진다. 기기 앱 수치는 Android의 `dumpsys meminfo`와 선택한 iOS Simulator의 앱 PID에서 각각 읽었다. [KiB 원시 수치와 기기 소유권 확인 결과](../assets/react-native/native-benchmarks-2026-11-29.json)

## 원시 표본 및 재현

| 작업 | 실행 순서의 밀리초 |
| --- | --- |
| Web 웜 렌더 | 398, 400, 417, 398, 399, 400, 399, 416, 399, 402 |
| Web 저장 → 세 카드 | 526, 494, 416, 410, 390, 398, 408, 398, 393, 393 |
| Web 탭 → 이미지 | 484, 466, 469, 451, 450, 466, 467, 467, 467, 467 |
| iOS 웜 CLI | 1161, 1401, 1071, 1168, 1044 |
| iOS 웜 캡처 | 674, 725, 618, 713, 597 |
| Android 최초 웜 CLI | 2597, 2599, 2571, 2542, 2579 |
| Android 최초 웜 캡처 | 2185, 2162, 2156, 2134, 2156 |

Web 측정기는 실제 Git worktree 세 개를 만들어 격리된 상태 디렉터리에서 CLI를 실행한다. 아래 명령을 저장소 루트에서 실행한다. 기기 측정에는 [Debug Host 빌드·설치 절차](../tests/react-native/device.md)가 필요하다.

```sh
node tests/react-native/benchmark.mjs 10
node tests/react-native/device.mjs ios "$IOS_UDID"
node tests/react-native/device.mjs android "$ANDROID_SERIAL" --warm-runs 15 --max-warm-p50-ms 2000
node tests/react-native/device.mjs android "$ANDROID_SERIAL" --samples 10 --warm-runs 10 --max-warm-p50-ms 2000 --output .cache/native-after/input
node tests/react-native/device.mjs android "$ANDROID_SERIAL" --refresh --samples 10 --output .cache/native-after/save
```

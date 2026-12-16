# 모바일 앱 스토어 배포 따라하기 — Android · iOS

**공식 요구사항 확인일: 2026-12-16 (KST).** 일반 휴대전화용 Google Play와 iPhone/iPad App Store 공개 배포를 기준으로 한다. 계정 등록, 서명, 스토어 설정과 심사 흐름은 앱 프레임워크와 무관하다. 빌드 명령은 Flutter 기준으로 예시를 들고, 네이티브 앱은 Android Studio나 Xcode에서 같은 배포용 파일을 만들면 된다.

**전체 순서:** 공통 준비 → 스토어에 앱 등록 → 서명된 빌드 업로드 → 테스트 설치 → 심사 제출 → 공개 확인. **업로드, 심사 제출, 공개는 서로 다른 단계**다.

## 1. 두 스토어 공통 준비

| 준비물           | 무엇을 정하거나 확인하는가                                                                                                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 개발자 계정      | Android는 Google Play Console, iOS는 Apple Developer Program과 App Store Connect 계정이 필요하다. 본인/조직 정보 확인과 약관 동의를 끝내고 앱을 만들고 업로드할 권한이 있는지 확인한다.                                                     |
| 앱 식별자        | Android는 `applicationId`, iOS는 Bundle ID를 확인한다. 예시는 `com.example.myapp`이며 그대로 등록하지 않는다. 업데이트라면 기존 스토어 레코드와 식별자를 유지한다.                                                                          |
| 버전과 빌드 번호 | 예를 들어 Flutter의 `version: 1.0.0+1`에서 `1.0.0`은 사용자에게 보이는 버전, `1`은 빌드 번호다. 새 바이너리를 올릴 때 콘솔에서 이미 사용한 번호를 확인하고 더 큰 번호를 쓴다. 이미 올린 동일 빌드를 테스트에서 공개로 넘기는 것과는 다르다. |
| 스토어 정보      | 앱 이름·설명·아이콘·실제 기기 스크린샷·지원 연락처·개인정보처리방침 URL·공개 국가·가격을 준비한다. 콘솔에 표시되는 현재 자산 규격을 기준으로 만든다.                                                                                        |
| 출시 환경        | 서버가 있는 앱은 심사자와 사용자가 접속할 수 있는 HTTPS API를 준비한다. 출시 빌드에 localhost, 테스트 데이터, 관리자 비밀번호, 서버/API 비밀 키를 넣지 않는다. 앱에 포함되는 `.env`나 빌드 인수는 비밀 저장소가 아니다.                     |

아래는 **해당 기능이 있는 앱만** 점검한다.

- **로그인·회원가입:** 심사자가 접근 제한을 통과할 수 있도록 테스트 계정과 조작 방법을 콘솔의 심사 정보에 입력한다. 계정 생성 기능이 있다면 앱에서 본인 계정 삭제를 시작할 수 있어야 한다. Google Play는 앱 없이도 삭제를 요청하는 웹 경로를 추가로 요구한다. [Google 계정 삭제](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en) · [Apple 계정 삭제](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion)
- **소셜 로그인·사용자 콘텐츠:** iOS에서 타사 로그인으로 앱의 주 계정을 인증한다면 Apple 4.8의 동등한 로그인 옵션과 예외를 확인한다. 사용자가 글·채팅·미디어를 올릴 수 있다면 적용되는 콘텐츠 정책, 신고·차단·중재와 공개 연락처를 준비한다. [Apple 심사 기준 1.2·4.8](https://developer.apple.com/app-store/review/guidelines/) · [Google 사용자 콘텐츠 정책](https://support.google.com/googleplay/android-developer/answer/9876937?hl=en)
- **SDK·권한·추적·AI:** 광고·분석·푸시·외부 AI SDK까지 실제 수집·전송·공유 내용을 조사하고, 두 콘솔의 개인정보 신고와 실제 동작을 맞춘다. 기능에 해당하는 권한·고지·동의만 요청한다. [Google Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) · [Apple App Privacy](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy/)

## 2. iOS — Xcode에서 직접 배포

**준비물:** macOS, Xcode, Apple Developer Program, App Store Connect 권한. 2026-12-16 기준 업로드용 빌드는 **Xcode 26 이상·iOS 26 SDK 이상**, 제출용 iOS 배포 타깃의 정책 최소는 iOS 13이다. SDK는 빌드에 쓰는 버전이고 배포 타깃은 앱이 지원하는 최소 OS다. 프레임워크/플러그인이 요구하는 최소 OS가 더 높다면 그 값을 유지한다. Apple은 2027년 4월부터 iOS 27 SDK 이상과 iOS 15 이상 타깃을 예고했다. [현재 요구사항](https://developer.apple.com/support/upcoming-requirements/) · [예고된 변경](https://developer.apple.com/app-store/submitting/)

### iOS 1. 웹에서 앱 레코드 만들기

1. [Apple Developer](https://developer.apple.com/account/)에서 사용할 Team의 명시적 Bundle ID를 등록한다. 이미 등록돼 있다면 새로 만들지 않는다.
2. [App Store Connect](https://appstoreconnect.apple.com/) → **Apps → + → New App**. iOS를 선택하고 앱 이름, 기본 언어, Bundle ID와 내부 식별용 SKU를 입력한다. 목록에서 Bundle ID가 안 보이면 Team과 등록 여부를 먼저 확인한다. [앱 레코드 만들기](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app)

**완료 확인:** App Store Connect의 Apps 목록에 대상 앱이 보인다.

### iOS 2. Xcode 열고 서명 맞추기

Flutter라면 앱의 루트 폴더에서 실행한다. `Open in Xcode`로 같은 워크스페이스를 여는 것도 된다.

```bash
flutter pub get
open ios/Runner.xcworkspace
```

네이티브 앱은 사용하는 Xcode 프로젝트 또는 워크스페이스를 연다. Xcode에서 **앱 Target → Signing & Capabilities**로 들어가 실제 Team과 Bundle ID를 확인한다. 자동 서명을 사용하는 프로젝트라면 **Automatically manage signing**을 켜고 서명 오류를 해결한다. Flutter 기본 Target 이름은 `Runner`다. 버전·빌드 번호와, 해당되는 푸시·로그인 capability나 권한 문구도 확인한다. [Flutter Xcode 설정](https://docs.flutter.dev/deployment/ios#review-xcode-project-settings)

**완료 확인:** 앱 레코드와 Xcode의 Bundle ID가 정확히 같고, 올바른 Team에서 앱을 서명할 수 있다.

### iOS 3. Archive 만들고 업로드하기

1. Xcode 상단에서 **앱 스킴 → Any iOS Device** 또는 실제 연결된 기기를 고른다. 스토어 배포용으로는 시뮬레이터를 선택하지 않는다.
2. **Product → Archive**를 누른다. 이 단계가 앱을 새로 빌드하고 배포용 아카이브를 만든다. `flutter build ios`는 사전 빌드 확인용으로 실행해도 되지만, Xcode Archive의 필수 단계는 아니다.
3. **Window → Organizer → Archives**에서 방금 생성한 아카이브를 선택한다. 필요하면 **Validate App**을 사용한다. **Distribute App → App Store Connect**를 선택하고 안내에 따라 업로드한다. 같은 빌드를 앱 심사에도 쓰려면 **TestFlight Internal Only**를 선택하지 않는다. [Xcode Archive·배포](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases/) · [내부 전용 업로드 제한](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/)
4. App Store Connect의 **TestFlight**에서 빌드 처리가 끝났는지 확인한다. 암호화·수출 규정 질문은 실제 사용에 맞춰 답한다. 적용되는 SDK 개인정보 매니페스트와 Required Reason API 신고는 콘솔 App Privacy 답변과 별도로 확인한다. [빌드 업로드](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds) · [SDK 요구사항](https://developer.apple.com/support/third-party-SDK-requirements/) · [수출 규정](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance)

**완료 확인:** 처리된 빌드의 버전과 번호가 App Store Connect에 표시된다. 이 상태는 공개가 아니다.

> **터미널로 만드는 대안:** Flutter에서 `flutter build ipa --release`를 실행하면 `build/ios/archive/`와 `build/ios/ipa/`에 결과가 생성된다. 아카이브는 Xcode Organizer에서, IPA는 Transporter에서 업로드할 수 있다. 위 Xcode Archive 경로와 이 방법을 둘 다 할 필요는 없다. [Flutter 아카이브·IPA 가이드](https://docs.flutter.dev/deployment/ios#create-a-build-archive-and-upload-to-app-store-connect)

### iOS 4. TestFlight → 심사 → 공개

1. **TestFlight → Internal Testing**에서 그룹에 빌드를 추가하고 iPhone 실기기에 TestFlight 앱으로 설치한다. 외부 테스터를 초대한다면 외부 테스트용 첫 빌드는 베타 심사가 필요하다. [TestFlight 외부 테스트](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers)
2. **App Store Connect → 앱 → iOS 버전 페이지**에서 검증한 빌드를 선택한다. 스크린샷·설명·App Privacy·연령 등급·지원 URL·심사 연락처와, 필요하면 데모 계정을 채운다. 처음이라면 **수동 공개**를 선택하면 승인 후 공개 전 한 번 더 확인할 수 있다. [스크린샷 규격](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications) · [연령 등급](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating)
3. **Add for Review → Submit for Review**까지 누른다. 수동 공개를 선택했고 승인 후 **Pending Developer Release**가 되면 **Release This Version**으로 공개한다. TestFlight에 올리는 것만으로는 스토어 심사가 제출되지 않는다. [심사 제출](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-app) · [수동 공개](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option)

## 3. Android — 서명된 AAB를 Google Play Console로 배포

**준비물:** Android SDK/빌드 도구와 Play Console 권한. 2026-12-16 기준 일반 휴대전화 신규 앱·업데이트의 `targetSdk`는 **Android 16(API 36) 이상**이다. `minSdk`(설치 가능한 최소 OS)와 다르다. 64비트 16 KB 페이지 호환성도 Play의 검증 항목이다. 공식 가이드는 미지원 업데이트 차단을 2027-02-01부터 명시하므로, 첫 제출에서도 최종 AAB와 실기기/에뮬레이터로 미리 검증한다. [대상 API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en) · [16 KB 확인 방법](https://developer.android.com/guide/practices/page-sizes)

### Android 1. 웹에서 앱 만들기

1. [Play Console](https://play.google.com/console/)에서 개발자 계정과 연락처·신원 확인을 완료한다. 신규 개인 계정에 기기 확인이 표시되면 계정 소유자가 Play Console 모바일 앱으로 실제 기기 확인도 한다.
2. **Create app**에서 앱 이름, 기본 언어, 앱/게임, 무료/유료 등 정보를 입력한다. 패키지 이름은 실제 `applicationId`와 일치시킨다. 기존 앱의 업데이트라면 새 앱을 만들지 않는다. 콘솔 홈에서 개발자 인증과 패키지 등록 상태도 확인한다. [앱 설정](https://support.google.com/googleplay/android-developer/answer/9859152?hl=en) · [개인 계정 기기 확인](https://support.google.com/googleplay/android-developer/answer/14316361?hl=en) · [패키지 등록](https://support.google.com/googleplay/android-developer/answer/16984799?hl=en)

**완료 확인:** 대시보드에서 대상 앱이 보이고 앱 설정 절차에 접근할 수 있다.

### Android 2. 릴리스 서명과 AAB 빌드

1. **처음 배포하는 앱**이면 업로드용 keystore를 생성한다. 아래는 JDK의 `keytool`을 사용하는 예시다. 이미 Play에 등록된 앱이라면 기존 등록된 업로드 키를 사용한다.

   ```bash
   keytool -genkeypair -v -keystore "$HOME/my-app-upload.jks" \
     -storetype JKS -keyalg RSA -keysize 2048 -validity 10000 -alias upload
   ```

2. Flutter에서는 `android/key.properties`에 `storeFile`(키 파일 절대 경로), `storePassword`, `keyAlias`(예: `upload`), `keyPassword`를 설정한다. 실제 프로젝트의 `android/app/build.gradle.kts` 또는 `build.gradle`에 맞는 공식 예시로 **release 서명**에 연결한다. 기본 `debug` 서명을 릴리스에 그대로 쓰지 않는다. 키·비밀번호·`key.properties`는 커밋하지 않고 별도 보관한다. [Flutter 릴리스 서명](https://docs.flutter.dev/deployment/android#sign-the-app)
3. Flutter 프로젝트 루트에서 실행한다.

   ```bash
   flutter pub get
   flutter analyze
   flutter test
   flutter build appbundle --release
   ```

   기본 빌드의 결과물은 `build/app/outputs/bundle/release/`의 `.aab`다. 빌드 종류를 나눈 앱은 출력 경로가 다를 수 있다. Play Console의 **App integrity**와 첫 릴리스 화면에서 Play App Signing을 확인한다. 개발자는 **업로드 키**로 AAB를 서명하고, Google Play는 **앱 서명 키**로 사용자에게 배포할 APK를 서명한다. OAuth나 외부 SDK가 서명 인증서를 요구한다면 Play에서 배포하는 인증서로도 확인한다. [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756?hl=en)

**Android Studio에서 만드는 대안:** **Build → Generate Signed Bundle/APK → Android App Bundle**을 선택한다. 앱 모듈, 업로드 keystore와 alias, `release` 빌드 종류를 지정하고 **Create**를 누른다. 이 방법을 쓰면 같은 바이너리를 CLI에서 다시 만들 필요는 없다. [Android Studio 서명 가이드](https://developer.android.com/studio/publish/app-signing#sign_release)

**완료 확인:** 릴리스 서명된 `.aab`가 생긴다. 다음 단계에서 이 파일을 Play Console에 업로드한다.

### Android 3. 내부 테스트 → 필요한 비공개 테스트

1. **Internal testing → Create new release**에서 AAB와 테스트 안내를 추가하고 테스터를 지정한다. 참여 링크로 **Play 스토어 설치본**을 설치해 본다. APK를 직접 설치한 결과만으로는 스토어 서명이나 배포 설정이 검증되지 않는다.
2. **2023-11-13 이후에 만든 개인 개발자 계정**은 첫 프로덕션 접근 전에 **Closed testing에 최소 12명이 14일 연속 참여(옵트인)**해야 한다. 내부 테스트와 다른 트랙이다. 실제 테스트 결과와 수정 기록을 남긴 뒤 대시보드의 **Apply for production access**로 신청한다. 조건을 채워도 자동 승인은 아니다. [개인 개발자 계정 테스트 요건](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en)

### Android 4. 스토어 정보 → 심사 → 공개

1. **Main store listing**의 아이콘·스크린샷·설명과 **App content**의 개인정보처리방침, App access, 광고, 대상 연령과 콘텐츠 등급, Data safety를 완성한다. 해당하면 계정 삭제 URL·미디어 권한 등 추가 선언을 입력한다. 내부 테스트만 할 때의 Data safety 예외를 비공개 테스트나 프로덕션에도 적용하지 않는다. [App content](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en) · [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)
2. **Production → Create new release**에서 테스트한 출시 후보 AAB를 선택하고 출시 노트·국가를 확인한다. **Publishing overview**에서 심사 전 변경사항을 보고, 콘솔이 대기 상태라면 **Send for review**를 누른다.
3. 첫 공개는 업데이트처럼 퍼센트 단계 배포를 선택할 수 없다. 처음부터 Managed publishing으로 공개를 언제나 보류할 수 있다고 가정하지 말고, 운영 준비를 마친 뒤 심사를 제출한다. [릴리스 절차](https://support.google.com/googleplay/android-developer/answer/9859348?hl=en) · [단계 배포](https://support.google.com/googleplay/android-developer/answer/6346149?hl=en) · [공개 시점 관리](https://support.google.com/googleplay/android-developer/answer/9859654?hl=en)

## 4. 제출 전 마지막 확인과 다음 업데이트

- [ ] 스토어에서 받은 릴리스 설치본을 실제 기기에서 새로 설치해 앱 시작·핵심 기능·오프라인/권한 거부를 확인했다. 로그인·결제·푸시·계정 삭제가 있다면 각각 실제 배포 설정으로 확인했다.
- [ ] 앱 설명·스크린샷·데이터 신고와 실제 동작이 일치하고, 공개 링크와 심사 계정이 정상 동작한다.
- [ ] 공개할 국가, 가격, 버전/빌드 번호와 앱 레코드가 맞다. 스테이징 전용 빌드를 공개용으로 올리지 않는다.
- [ ] 승인 후 실제 스토어에서 앱을 설치한다. Play의 Android vitals, App Store Connect의 충돌 지표, 서버 오류를 확인할 담당자를 정했다.

업데이트할 때는 **기존 앱 레코드를 그대로 사용**한다. 바이너리를 바꿨다면 번호를 올리고 새 릴리스를 테스트한 뒤 다시 심사한다. 필요한 경우 Android 퍼센트 배포나 [iOS 자동 업데이트 단계 배포](https://developer.apple.com/help/app-store-connect/update-your-app/release-a-version-update-in-phases)를 활용한다. 공개를 중단해도 이미 설치한 사용자의 앱이 즉시 이전 버전으로 돌아가지는 않는다.

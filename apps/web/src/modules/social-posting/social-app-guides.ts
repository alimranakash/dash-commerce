import type { SocialOAuthProvider } from "./social-platforms";

/**
 * How a seller makes an app of their own, for each platform.
 *
 * Written from the platforms' own developer documentation as it stood in
 * December 2026, and kept in Bangla and English because the people following it
 * have never seen a developer site before. The names in quotes are the ones on
 * the platform's screen, so they stay in English in both.
 */

export type GuideLanguage = "bn" | "en";
type Words = Record<GuideLanguage, string>;

export type GuideStep = {
  /** Something of ours to paste there, shown with a Copy button. */
  copy?: "domain" | "photoFolder" | "privacy" | "redirect" | "scopes";
  /** Where TikTok's ownership file is handed over. */
  upload?: true;
  words: Words;
};

export type SocialAppGuide = {
  /** What to expect, said before any work is done. */
  about: Words;
  idLabel: string;
  label: string;
  secretLabel: string;
  site: string;
  siteLabel: string;
  steps: GuideStep[];
  /** A limit worth knowing before starting, where there is one. */
  warning?: Words;
};

export const SOCIAL_APP_GUIDES: Record<SocialOAuthProvider, SocialAppGuide> = {
  meta: {
    about: {
      bn: "একটা app দিয়েই Facebook Page আর Instagram দুটোতে post হবে। শুধু নিজের Page-এ post করার জন্য Facebook-এর App Review লাগে না।",
      en: "One app posts to both your Facebook Page and Instagram. Posting to your own Page does not need Facebook's App Review."
    },
    idLabel: "App ID",
    label: "Facebook + Instagram",
    secretLabel: "App secret",
    site: "https://developers.facebook.com/apps",
    siteLabel: "Meta for Developers",
    steps: [
      {
        words: {
          bn: "যে Facebook account দিয়ে আপনার Page চালান, সেটা দিয়ে Meta for Developers-এ login করুন। প্রথমবার হলে developer হিসেবে register করতে বলবে। তারপর “Create app” চাপুন।",
          en: "Sign in to Meta for Developers with the Facebook account that manages your Page. The first time, it asks you to register as a developer. Then press “Create app”."
        }
      },
      {
        words: {
          bn: "App-এর নাম (দোকানের নাম দিলেই হবে) আর email দিয়ে “Next” চাপুন।",
          en: "Enter an app name (your shop's name is fine) and your email, then press “Next”."
        }
      },
      {
        words: {
          bn: "“Use cases” ধাপে বাম পাশের “Content management” চাপুন (প্রথম তালিকায় এগুলো থাকে না)। তারপর “Manage everything on your Page” বেছে নিন। Instagram-ও চাইলে সাথে “Manage messaging and content on Instagram” বেছে নিন।",
          en: "Under “Use cases”, press “Content management” on the left (the first list does not show these). Then choose “Manage everything on your Page”. If you want Instagram too, also choose “Manage messaging and content on Instagram”."
        }
      },
      {
        words: {
          bn: "“Business” ধাপে “I don't want to connect a business portfolio yet” বেছে নিন, “Next” চেপে শেষে “Go to dashboard” চাপুন।",
          en: "Under “Business”, choose “I don't want to connect a business portfolio yet”, press “Next”, and finish with “Go to dashboard”."
        }
      },
      {
        copy: "scopes",
        words: {
          bn: "বাম পাশের “Use cases” খুলে “Customize” চাপুন, আর এই permission-গুলোর পাশে “Add” চাপুন। Instagram-এর জন্য “API setup with Facebook Login” বেছে নিতে হবে। instagram দিয়ে শুরু দুটো শুধু Instagram চাইলে লাগবে।",
          en: "Open “Use cases” on the left, press “Customize”, and press “Add” beside each of these permissions. For Instagram, pick “API setup with Facebook Login”. The two that start with instagram are only needed for Instagram."
        }
      },
      {
        copy: "redirect",
        words: {
          bn: "বাম পাশের “Facebook Login for Business” > “Settings”-এ যান। “Valid OAuth Redirect URIs” ঘরে এই ঠিকানা বসিয়ে save করুন।",
          en: "Go to “Facebook Login for Business” > “Settings” on the left. Paste this address into “Valid OAuth Redirect URIs” and save."
        }
      },
      {
        copy: "privacy",
        words: {
          bn: "“App settings” > “Basic”-এ যান। “Privacy policy URL” আর “User data deletion”, দুই জায়গাতেই এই link বসান। একটা app icon (কমপক্ষে 512×512) আর category দিয়ে save করুন।",
          en: "Go to “App settings” > “Basic”. Paste this link into both “Privacy policy URL” and “User data deletion”. Add an app icon (at least 512×512) and a category, then save."
        }
      },
      {
        copy: "domain",
        words: {
          bn: "একই page-এর “App domains” ঘরে এই ঠিকানা বসিয়ে Enter চাপুন, তারপর save করুন। Save না হলে নিচের “Add platform” > “Website” চেপে “Site URL”-এ একই ঠিকানা সামনে https:// দিয়ে বসান। এটা বাদ গেলে Connect চাপলে “Can't load URL” আসে।",
          en: "On the same page, paste this into “App domains”, press Enter and save. If it will not save, press “Add platform” > “Website” at the bottom and enter the same address with https:// in front as the “Site URL”. Without this, Connect shows “Can't load URL”."
        }
      },
      {
        words: {
          bn: "একই page থেকে “App ID” আর “App secret” (“Show” চাপলে দেখা যায়) copy করে নিচের ঘরে বসিয়ে Save করুন।",
          en: "On the same page, copy “App ID” and “App secret” (press “Show” to see it) into the boxes below and save."
        }
      },
      {
        words: {
          bn: "শেষে বাম পাশের “Publish” থেকে app-টা publish করুন। এটা না করলে post শুধু আপনি দেখবেন, customer দেখবে না।",
          en: "Last, publish the app from “Publish” on the left. Until you do, only you can see the posts, not your customers."
        }
      }
    ]
  },
  pinterest: {
    about: {
      bn: "Pinterest আগে আপনার আবেদন দেখে অনুমোদন দেয়, তারপর key দেয়।",
      en: "Pinterest looks at your request first, and gives you the keys once it approves."
    },
    idLabel: "App ID",
    label: "Pinterest",
    secretLabel: "App secret key",
    site: "https://developers.pinterest.com/apps/",
    siteLabel: "Pinterest Developers",
    steps: [
      {
        words: {
          bn: "Pinterest Developers-এ Pinterest business account দিয়ে login করুন। না থাকলে বিনামূল্যে বানানো যায়।",
          en: "Sign in to Pinterest Developers with a Pinterest business account. You can make one for free."
        }
      },
      {
        copy: "privacy",
        words: {
          bn: "“My apps” > “Connect app” চাপুন এবং form পূরণ করুন। নামে “Pinterest” লিখবেন না। Privacy policy-র ঘরে এই link দিন।",
          en: "Press “My apps” > “Connect app” and fill in the form. Do not put “Pinterest” in the name. Use this link as the privacy policy."
        }
      },
      {
        copy: "redirect",
        words: {
          bn: "অনুমোদন পেলে “My apps”-এ app-এর “Manage” > “Configure” খুলে “Redirect URIs”-এ এই ঠিকানা যোগ করুন।",
          en: "Once approved, open “Manage” > “Configure” for the app in “My apps” and add this address under “Redirect URIs”."
        }
      },
      {
        words: {
          bn: "সেখান থেকে App ID আর App secret key copy করে নিচের ঘরে বসিয়ে Save করুন।",
          en: "Copy the App ID and App secret key from there into the boxes below and save."
        }
      },
      {
        words: {
          bn: "সবাই যেন pin দেখতে পায়, সেজন্য “My apps”-এ app-এর “Upgrade” চেপে Standard access চান। এখানে connect করার একটা screen recording দিতে হয়।",
          en: "So that everyone can see your pins, press “Upgrade” on the app in “My apps” and ask for Standard access. It asks for a screen recording of you connecting."
        }
      }
    ],
    warning: {
      bn: "শুরুতে Pinterest “Trial access” দেয়। তখন pin শুধু আপনি দেখতে পান। Standard access পাওয়ার পর সবাই দেখবে।",
      en: "Pinterest starts you on “Trial access”, where only you can see the pins. Everyone can once you have Standard access."
    }
  },
  threads: {
    about: {
      bn: "নিজের profile-এ post করার জন্য App Review লাগে না, শুধু নিজেকে tester হিসেবে যোগ করতে হয়।",
      en: "Posting to your own profile does not need App Review. You only add yourself as a tester."
    },
    idLabel: "Threads app ID",
    label: "Threads",
    secretLabel: "Threads app secret",
    site: "https://developers.facebook.com/apps",
    siteLabel: "Meta for Developers",
    steps: [
      {
        words: {
          bn: "Meta for Developers-এ login করে “Create app” চাপুন এবং use case হিসেবে Threads API বেছে নিন। Facebook-এর app থাকলেও Threads-এর জন্য আলাদা app বানান।",
          en: "Sign in to Meta for Developers, press “Create app” and choose the Threads API use case. Make a separate app for Threads even if you have one for Facebook."
        }
      },
      {
        copy: "scopes",
        words: {
          bn: "“Use cases” > “Customize” থেকে এই permission-গুলো “Add” করুন।",
          en: "Under “Use cases” > “Customize”, press “Add” for these permissions."
        }
      },
      {
        copy: "redirect",
        words: {
          bn: "সেখানকার “Settings”-এ OAuth redirect URI-র ঘরে এই ঠিকানা বসান।",
          en: "In “Settings” there, paste this address as the OAuth redirect URI."
        }
      },
      {
        copy: "privacy",
        words: {
          bn: "একই জায়গায় “Deauthorize callback URL” আর “Data Deletion Requests URL”, দুটোতেই এই link বসিয়ে “Save” চাপুন।",
          en: "In the same place, paste this link into both “Deauthorize callback URL” and “Data Deletion Requests URL”, then press “Save”."
        }
      },
      {
        words: {
          bn: "“App roles” > “Roles” > “Add People” > “Threads Tester”-এ নিজের Threads username দিন। তারপর Threads-এর “Account Settings” > “Website permissions”-এ গিয়ে invite accept করুন।",
          en: "Under “App roles” > “Roles” > “Add People” > “Threads Tester”, enter your own Threads username. Then accept the invite in Threads, under “Account Settings” > “Website permissions”."
        }
      },
      {
        words: {
          bn: "“Settings” থেকে “Threads app ID” আর “Threads app secret” copy করে নিচের ঘরে বসান। সাধারণ App ID নয়, Threads লেখা দুটোই লাগবে।",
          en: "Copy “Threads app ID” and “Threads app secret” from “Settings” into the boxes below. It must be the two with Threads in the name, not the ordinary App ID."
        }
      }
    ]
  },
  tiktok: {
    about: {
      bn: "TikTok-এ post সরাসরি publish হয় না। আপনার TikTok inbox-এ draft হয়ে আসে, সেখান থেকে আপনি Post চাপেন।",
      en: "TikTok posts are not published directly. They arrive as drafts in your TikTok inbox, and you press Post there."
    },
    idLabel: "Client key",
    label: "TikTok",
    secretLabel: "Client secret",
    site: "https://developers.tiktok.com/apps",
    siteLabel: "TikTok for Developers",
    steps: [
      {
        words: {
          bn: "TikTok for Developers-এ login করুন, উপরের profile icon > “Manage apps” > “Connect an app” চাপুন।",
          en: "Sign in to TikTok for Developers, then press your profile icon > “Manage apps” > “Connect an app”."
        }
      },
      {
        copy: "photoFolder",
        words: {
          bn: "App page-এর উপরের “URL properties” খুলে “URL prefix” বেছে নিন, এই ঠিকানা বসান, আর TikTok যে .txt file দেয় সেটা download করুন।",
          en: "Open “URL properties” at the top of the app page, choose “URL prefix”, paste this address, and download the .txt file TikTok gives you."
        }
      },
      {
        upload: true,
        words: {
          bn: "সেই file-টা এখানে upload করুন, তারপর TikTok-এ ফিরে “Verify” চাপুন।",
          en: "Upload that file here, then go back to TikTok and press “Verify”."
        }
      },
      {
        words: {
          bn: "App-এর নামের পাশের switch “Sandbox”-এ দিন, “Create Sandbox” চাপুন, একটা নাম দিয়ে “Confirm” করুন।",
          en: "Turn the switch beside the app's name to “Sandbox”, press “Create Sandbox”, name it, and press “Confirm”."
        }
      },
      {
        copy: "redirect",
        words: {
          bn: "“Add products” থেকে “Login Kit” আর “Content Posting API” যোগ করুন। Login Kit-এর Redirect URI-তে এই ঠিকানা বসান।",
          en: "From “Add products”, add “Login Kit” and “Content Posting API”. Paste this address as Login Kit's Redirect URI."
        }
      },
      {
        copy: "scopes",
        words: {
          bn: "“Scopes” অংশে এই দুটো যোগ করে “Apply changes” চাপুন।",
          en: "Under “Scopes”, add these two and press “Apply changes”."
        }
      },
      {
        words: {
          bn: "“Sandbox settings” > “Target users” > “Add account” থেকে নিজের TikTok account যোগ করুন।",
          en: "Under “Sandbox settings” > “Target users” > “Add account”, add your own TikTok account."
        }
      },
      {
        words: {
          bn: "“Credentials” থেকে Client key আর Client secret copy করে নিচের ঘরে বসিয়ে Save করুন।",
          en: "Copy the Client key and Client secret from “Credentials” into the boxes below and save."
        }
      }
    ],
    warning: {
      bn: "শুধু নিজের ব্যবহারের app TikTok অনুমোদন করে না, তাই এটা TikTok-এর “Sandbox”-এ চালাতে হয়। Sandbox-এ সব app-এ কাজ করবে, এমন নিশ্চয়তা TikTok দেয় না।",
      en: "TikTok does not approve apps made for one person's own use, so this runs in TikTok's “Sandbox”. TikTok does not promise that it works there for every app."
    }
  }
};

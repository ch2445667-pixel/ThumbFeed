import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy - ThumbFeed",
  description: "How ThumbFeed collects, uses and protects your data.",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold text-white">{title}</h2>
      <div className="mt-2 space-y-3 text-sm leading-relaxed text-white/75">{children}</div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-5 py-12 sm:py-16">
      <div className="rounded-[22px] glass-modal p-6 sm:p-9">
        <Link
          href="/"
          className="text-xs font-medium text-white/60 transition-colors hover:text-white"
        >
          Back to gallery
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-white">Privacy Policy</h1>
        <p className="mt-2 text-xs text-white/55">Last updated December 1, 2026</p>

        <Section title="Who can use ThumbFeed">
          <p>
            ThumbFeed is intended for creators and designers aged 18 and over. We do
            not knowingly collect personal information from anyone under 18 years
            of age.
          </p>
        </Section>

        <Section title="What we collect">
          <p>
            You can browse the public gallery without signing in. If you sign in
            with Google, we receive your basic account identifiers from Firebase
            Authentication: your user ID, name, verified email address, and profile
            photo. If you create custom profile details, boards, or saved
            collections, that data is stored so your workspace syncs across your
            devices. Display preferences such as theme, grid density, and view mode
            remain in your browser&apos;s local storage.
          </p>
        </Section>

        <Section title="Pinterest Integration (Read-Only OAuth)">
          <p>
            If you choose to connect your Pinterest account via OAuth 2.0,
            ThumbFeed requests read-only permissions (<code>boards:read</code>,{" "}
            <code>pins:read</code>, and <code>user_accounts:read</code>) solely to
            display your selected Pinterest boards inside your private Pinterest
            workspace. OAuth tokens are encrypted at rest on the server and strictly
            scoped to your ThumbFeed user ID.
          </p>
          <p>
            ThumbFeed does not download or mirror your Pinterest images into
            Cloudflare R2, does not store permanent databases of Pinterest Pin
            payloads, does not modify anything on Pinterest, and never exposes
            Pinterest account data or Pins to AI agents or the MCP server. You can
            disconnect Pinterest at any time in Settings &rarr; Pinterest to
            immediately delete your stored Pinterest tokens and clear synced
            board state.
          </p>
        </Section>

        <Section title="How we use it">
          <p>
            Your data is used strictly to operate ThumbFeed: authenticating your
            session, syncing your profile and saved boards, enforcing administrator
            access controls for uploads, serving curated thumbnail assets, and
            retrieving your authorized Pinterest boards on demand. We do not sell
            personal data, show third-party ads, or share user lists with
            advertisers.
          </p>
        </Section>

        <Section title="Where it lives &amp; data transfers">
          <p>
            ThumbFeed operates from Pakistan and uses Google Firebase (Authentication
            and Firestore) and Cloudflare R2 object storage to host application data
            and media assets. Local browser preferences stay on your device unless
            you sign in to sync your profile or boards.
          </p>
        </Section>

        <Section title="Retention, self-serve deletion &amp; contact">
          <p>
            Signing out clears locally cached profile and board state from your
            browser immediately. Your synced profile and boards remain only while
            your account is active. You can disconnect Pinterest at any time from
            Settings &rarr; Pinterest, or permanently delete your account, profile
            metadata, and synced boards directly at any time from the Edit Profile
            menu in the sidebar (&ldquo;Delete Account &amp; Data&rdquo;). For
            privacy questions or manual deletion assistance, contact{" "}
            <a
              href="mailto:canonwater2025@gmail.com"
              className="underline hover:text-white"
            >
              canonwater2025@gmail.com
            </a>
            .
          </p>
        </Section>
      </div>
    </main>
  );
}

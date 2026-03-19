import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import SettingsMenu from '../components/SettingsMenu';
import FloatingPageLabel from './components/FloatingPageLabel';
import PromptChainTool from './components/PromptChainTool';
import styles from './protected.module.css';

export default async function ProtectedPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/');
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('is_superadmin,is_matrix_admin')
    .eq('id', user.id)
    .maybeSingle();

  const hasAdminAccess = profile?.is_superadmin === true || profile?.is_matrix_admin === true;
  if (profileError || !hasAdminAccess) {
    redirect('/');
  }

  return (
    <main className={styles.page}>
      <div className={styles.backgroundLayer} />
      <SettingsMenu showSignOut userEmail={user.email ?? null} profileId={user.id} />
      <FloatingPageLabel text="Prompt Chain Tool" />
      <div className={styles.shell}>
        <PromptChainTool />
      </div>
    </main>
  );
}

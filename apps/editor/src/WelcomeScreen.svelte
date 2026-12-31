<script lang="ts">
  import { templateSummary, type ProjectTemplate } from './project-templates';
  import { recentProjectLocation, type RecentProject } from './recent-projects';

  // Shown in the workspace when the app opens (Preferences > General > On app open), in place
  // of the untouched new project underneath. Every action here ends by closing it.
  let {
    templates, blankSummary, recent, unavailable, notice, busy, android,
    start, startBlank, openProject, openRecent, forget, preferences,
  }: {
    templates: readonly ProjectTemplate[];
    /** Size and frame rate of the project underneath, which "Blank project" keeps. */
    blankSummary: string;
    recent: readonly RecentProject[];
    /** Folders that could not be opened in this session, with the reason. */
    unavailable: Readonly<Record<string, string>>;
    notice: string;
    busy: boolean;
    android: boolean;
    start: (template: ProjectTemplate) => void;
    startBlank: () => void;
    openProject: () => void;
    openRecent: (project: RecentProject) => void;
    forget: (project: RecentProject) => void;
    preferences: () => void;
  } = $props();

  const edited = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  // The stage outline is drawn to scale inside a 72 × 48 box.
  function outline(template: ProjectTemplate) {
    const scale = Math.min(72 / template.width, 48 / template.height);
    return `width:${Math.round(template.width * scale)}px;height:${Math.round(template.height * scale)}px`;
  }
</script>

<section class="welcome-screen" data-welcome-screen aria-labelledby="welcome-title">
  <div class="welcome-content">
    <header>
      <span class="eyebrow">WELCOME</span>
      <h1 id="welcome-title">Start a project</h1>
    </header>
    {#if notice}<p class="welcome-notice" role="status">{notice}</p>{/if}

    <section aria-labelledby="welcome-start-new">
      <div class="welcome-heading">
        <h2 id="welcome-start-new">Start new</h2>
        <button type="button" class="welcome-quiet" disabled={busy} onclick={startBlank}
          title="Close the welcome screen and keep the blank project (Esc)">Blank project · {blankSummary}</button>
      </div>
      <div class="welcome-templates">
        {#each templates as template, index (template.id)}
          <button type="button" class="welcome-template" data-welcome-focus={index === 0 ? '' : undefined}
            data-template={template.id} disabled={busy} onclick={() => start(template)}>
            <span class="welcome-stage" aria-hidden="true"><span style={outline(template)}></span></span>
            <strong>{template.name}</strong>
            <span class="welcome-detail">{templateSummary(template)}</span>
          </button>
        {/each}
      </div>
    </section>

    <section aria-labelledby="welcome-recent">
      <div class="welcome-heading">
        <h2 id="welcome-recent">Recent projects</h2>
        <button type="button" class="welcome-open-project" disabled={busy} onclick={openProject}>Open project…</button>
      </div>
      {#if recent.length}
        <ul class="welcome-recent" aria-labelledby="welcome-recent">
          {#each recent as project (project.folder)}
            {@const problem = unavailable[project.folder]}
            <li class:unavailable={!!problem}>
              <div class="welcome-recent-row">
                <button type="button" class="welcome-recent-open" disabled={busy} onclick={() => openRecent(project)}>
                  <span class="file-dot" aria-hidden="true"></span>
                  <span class="welcome-recent-text">
                    <strong>{project.name}</strong>
                    <span class="welcome-detail">{recentProjectLocation(project.folder, android)}</span>
                  </span>
                  {#if project.at}<time class="welcome-detail" datetime={new Date(project.at).toISOString()}>{edited.format(project.at)}</time>{/if}
                </button>
                <button type="button" class="welcome-recent-remove" disabled={busy}
                  aria-label={`Remove ${project.name} from recent projects`} title="Remove from this list"
                  onclick={() => forget(project)}>×</button>
              </div>
              {#if problem}<p class="welcome-problem" role="alert">This project could not be opened. {problem}</p>{/if}
            </li>
          {/each}
        </ul>
      {:else}
        <p class="welcome-empty">Projects you open or save are listed here.</p>
      {/if}
    </section>

    <p class="hint">This screen appears when the app opens. To start with a new project or your last project instead, change
      <button type="button" class="welcome-quiet" disabled={busy} onclick={preferences}>Preferences › General › On app open</button>.</p>
  </div>
</section>

<style>
  .welcome-screen {
    position: absolute;
    inset: 0;
    /* Above the workspace's resize borders, floating script surface and panel popups; under open menus (50). */
    z-index: 40;
    display: flex;
    justify-content: center;
    overflow: auto;
    padding: 36px 24px;
    background: #20232a;
  }
  .welcome-content { width: min(880px, 100%); height: max-content; display: grid; gap: 26px; }
  header { display: grid; gap: 6px; }
  h1 { margin: 0; font-size: 23px; font-weight: 550; letter-spacing: -0.5px; }
  h2 { margin: 0; font-size: 13px; font-weight: 650; }
  .welcome-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 34px; margin-bottom: 8px; }
  .welcome-notice { margin: 0; padding: 8px 12px; border-radius: 6px; background: var(--accent-surface); color: var(--surface-text); }
  .welcome-detail { color: var(--accent-muted); font-size: 11px; }
  .welcome-quiet { padding: 4px 6px; color: var(--accent-text); }
  .hint { margin: 0; }
  .hint .welcome-quiet { padding: 0; font-size: inherit; }

  .welcome-templates { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
  .welcome-template {
    display: grid; justify-items: start; gap: 4px; padding: 14px; text-align: left;
    background: #2b2e38; border: 1px solid #454957; border-radius: 8px;
  }
  .welcome-template strong, .welcome-recent-open strong { font-size: 13px; font-weight: 600; }
  .welcome-template:hover:enabled, .welcome-recent-open:hover:enabled { background: var(--accent-subtle); border-color: var(--accent-border); }
  .welcome-stage { display: flex; align-items: center; justify-content: center; width: 100%; height: 64px; margin-bottom: 8px; border-radius: 5px; background: #1e2128; }
  .welcome-stage span { display: block; background: #ffffff; border-radius: 1px; box-shadow: 0 2px 8px #0008; }

  .welcome-open-project { padding: 7px 14px; background: var(--brand); color: var(--on-brand); font-weight: 650; }
  .welcome-open-project:hover:enabled { background: var(--brand-hover); }
  .welcome-recent { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
  .welcome-recent-row { display: flex; align-items: stretch; gap: 4px; }
  .welcome-recent-open {
    flex: 1; min-width: 0; display: flex; align-items: center; gap: 14px; padding: 10px 13px; text-align: left;
    border: 1px solid #454957; border-radius: 6px;
  }
  .welcome-recent-open .file-dot { flex-shrink: 0; }
  .welcome-recent-text { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .welcome-recent-text > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .welcome-recent-open time { flex-shrink: 0; }
  .welcome-recent-remove { flex-shrink: 0; width: 32px; padding: 0; font-size: 15px; color: var(--accent-muted); }
  .unavailable .welcome-recent-open { border-style: dashed; }
  .unavailable .welcome-recent-open strong { color: var(--accent-muted); }
  .welcome-problem { margin: 4px 36px 4px 2px; color: #ffb3bd; font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
  .welcome-empty { margin: 0; padding: 18px 13px; border: 1px dashed #454957; border-radius: 6px; color: var(--accent-muted); }
  @media (max-width: 560px) {
    .welcome-screen { padding: 20px 12px; }
    .welcome-recent-open time { display: none; }
  }
</style>

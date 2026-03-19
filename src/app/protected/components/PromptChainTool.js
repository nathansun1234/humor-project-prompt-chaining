'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './PromptChainTool.module.css';
import pageStyles from '../protected.module.css';

const CAPTION_TEXT_KEYS = ['caption', 'content', 'text', 'title', 'generated_caption', 'caption_text'];
const MODE_OPTIONS = [
  { id: 'modify-humor-flavors', label: 'Modify Humor Flavors' },
  { id: 'test-humor-flavor', label: 'Test Humor Flavor' },
];
const DESKTOP_MEDIA_QUERY = '(min-width: 900px)';
const HEIGHT_MEASURE_RETRY_FRAMES = 4;
const MODE_FADE_DURATION_MS = 260;
const STEP_FORM_DEFAULTS = {
  description: '',
  llm_system_prompt: '',
  llm_user_prompt: '',
  llm_temperature: '0.7',
  llm_input_type_id: '2',
  llm_output_type_id: '2',
  llm_model_id: '5',
  humor_flavor_step_type_id: '3',
  order_by: '',
};

function toDisplayText(value) {
  const normalizedValue = String(value ?? '').trim();
  return normalizedValue.length > 0 ? normalizedValue : null;
}

function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

function stepToDraft(step) {
  return {
    description: String(step?.description ?? ''),
    llm_system_prompt: String(step?.llm_system_prompt ?? ''),
    llm_user_prompt: String(step?.llm_user_prompt ?? ''),
    llm_temperature: String(step?.llm_temperature ?? ''),
    llm_input_type_id: String(step?.llm_input_type_id ?? ''),
    llm_output_type_id: String(step?.llm_output_type_id ?? ''),
    llm_model_id: String(step?.llm_model_id ?? ''),
    humor_flavor_step_type_id: String(step?.humor_flavor_step_type_id ?? ''),
    order_by: String(step?.order_by ?? ''),
  };
}

function extractCaptionText(record) {
  if (typeof record === 'string') {
    return record;
  }

  if (!record || typeof record !== 'object') {
    return '[no content]';
  }

  for (const key of CAPTION_TEXT_KEYS) {
    const value = record?.[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value;
    }
  }

  try {
    return JSON.stringify(record);
  } catch {
    return '[unreadable content]';
  }
}

function normalizeGeneratedCaptions(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }

  if (payload && typeof payload === 'object' && Array.isArray(payload.captions)) {
    return payload.captions;
  }

  return [];
}

function extractHistoryText(rawResponse) {
  if (typeof rawResponse === 'string') {
    try {
      const parsed = JSON.parse(rawResponse);
      const normalized = normalizeGeneratedCaptions(parsed);
      if (normalized.length > 0) {
        return normalized.map((entry) => extractCaptionText(entry)).join('\n');
      }

      return extractCaptionText(parsed);
    } catch {
      return rawResponse;
    }
  }

  if (rawResponse && typeof rawResponse === 'object') {
    const normalized = normalizeGeneratedCaptions(rawResponse);
    if (normalized.length > 0) {
      return normalized.map((entry) => extractCaptionText(entry)).join('\n');
    }

    return extractCaptionText(rawResponse);
  }

  return '[no response]';
}

async function getResponseErrorMessage(response, fallbackErrorMessage) {
  const rawBody = await response.text();

  if (!rawBody) {
    return `${fallbackErrorMessage} (HTTP ${response.status})`;
  }

  try {
    const parsedBody = JSON.parse(rawBody);
    if (typeof parsedBody?.error === 'string' && parsedBody.error.trim()) {
      return parsedBody.error;
    }

    if (typeof parsedBody?.message === 'string' && parsedBody.message.trim()) {
      return parsedBody.message;
    }
  } catch {
    return `${fallbackErrorMessage} (HTTP ${response.status})`;
  }

  return `${fallbackErrorMessage} (HTTP ${response.status})`;
}

async function requestJson(url, options = {}, fallbackErrorMessage = 'Request failed.') {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(await getResponseErrorMessage(response, fallbackErrorMessage));
  }

  return response.json();
}

function InfoHint({ label, description, align = 'left' }) {
  return (
    <span className={styles.infoHintRoot}>
      <button type="button" aria-label={label} className={styles.infoIconButton}>
        i
      </button>
      <span
        role="tooltip"
        className={`${styles.infoTooltip} ${align === 'right' ? styles.infoTooltipRight : styles.infoTooltipLeft}`}
      >
        {description}
      </span>
    </span>
  );
}

export default function PromptChainTool() {
  const modeTransitionTimeoutRef = useRef(null);
  const flavorEditorColumnRef = useRef(null);
  const stepEditorColumnRef = useRef(null);
  const [flavors, setFlavors] = useState([]);
  const [selectedFlavorId, setSelectedFlavorId] = useState('');
  const [steps, setSteps] = useState([]);
  const [stepDraftsById, setStepDraftsById] = useState({});
  const [captionHistory, setCaptionHistory] = useState([]);
  const [testImages, setTestImages] = useState([]);
  const [selectedImageId, setSelectedImageId] = useState('');
  const [generatedCaptions, setGeneratedCaptions] = useState([]);

  const [newFlavorForm, setNewFlavorForm] = useState({ description: '', slug: '' });
  const [editFlavorForm, setEditFlavorForm] = useState({ description: '', slug: '' });
  const [newStepForm, setNewStepForm] = useState(STEP_FORM_DEFAULTS);

  const [isBootLoading, setIsBootLoading] = useState(true);
  const [isRefreshingSteps, setIsRefreshingSteps] = useState(false);
  const [isRefreshingHistory, setIsRefreshingHistory] = useState(false);
  const [isRefreshingImages, setIsRefreshingImages] = useState(false);
  const [isCreatingFlavor, setIsCreatingFlavor] = useState(false);
  const [isSavingFlavor, setIsSavingFlavor] = useState(false);
  const [isDeletingFlavor, setIsDeletingFlavor] = useState(false);
  const [isCreatingStep, setIsCreatingStep] = useState(false);
  const [savingStepId, setSavingStepId] = useState('');
  const [deletingStepId, setDeletingStepId] = useState('');
  const [reorderingStepId, setReorderingStepId] = useState('');
  const [isGeneratingCaptions, setIsGeneratingCaptions] = useState(false);

  const [statusMessage, setStatusMessage] = useState('Loading prompt chain data...');
  const [errorMessage, setErrorMessage] = useState('');
  const [activePanelMode, setActivePanelMode] = useState('modify-humor-flavors');
  const [renderedPanelMode, setRenderedPanelMode] = useState('modify-humor-flavors');
  const [isModeContentVisible, setIsModeContentVisible] = useState(true);
  const [isDesktopLayout, setIsDesktopLayout] = useState(false);
  const [flavorEditorColumnHeight, setFlavorEditorColumnHeight] = useState(0);
  const [stepEditorColumnHeight, setStepEditorColumnHeight] = useState(0);

  const selectedFlavor = flavors.find((flavor) => String(flavor.id) === selectedFlavorId) ?? null;
  const selectedImage = testImages.find((image) => String(image.id) === selectedImageId) ?? null;

  const clearModeTransitionTimeout = useCallback(() => {
    if (modeTransitionTimeoutRef.current === null) {
      return;
    }

    window.clearTimeout(modeTransitionTimeoutRef.current);
    modeTransitionTimeoutRef.current = null;
  }, []);

  const handleModeChange = useCallback(
    (nextMode) => {
      if (nextMode === activePanelMode && nextMode === renderedPanelMode && isModeContentVisible) {
        return;
      }

      setActivePanelMode(nextMode);
      setIsModeContentVisible(false);
      clearModeTransitionTimeout();

      modeTransitionTimeoutRef.current = window.setTimeout(() => {
        setRenderedPanelMode(nextMode);
        setIsModeContentVisible(true);
        modeTransitionTimeoutRef.current = null;
      }, MODE_FADE_DURATION_MS);
    },
    [activePanelMode, clearModeTransitionTimeout, isModeContentVisible, renderedPanelMode]
  );

  useEffect(() => {
    void bootstrap();
  }, []);

  useEffect(() => {
    if (!selectedFlavor) {
      setEditFlavorForm({ description: '', slug: '' });
      return;
    }

    setEditFlavorForm({
      description: String(selectedFlavor.description ?? ''),
      slug: String(selectedFlavor.slug ?? ''),
    });
  }, [selectedFlavor]);

  useEffect(() => {
    if (!selectedFlavorId) {
      setSteps([]);
      setStepDraftsById({});
      setCaptionHistory([]);
      setGeneratedCaptions([]);
      return;
    }

    void Promise.all([
      refreshSteps(selectedFlavorId),
      refreshCaptionHistory(selectedFlavorId),
    ]);
  }, [selectedFlavorId]);

  useEffect(() => {
    return () => {
      clearModeTransitionTimeout();
    };
  }, [clearModeTransitionTimeout]);

  useEffect(() => {
    const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const syncLayout = () => {
      setIsDesktopLayout(mediaQuery.matches);
    };

    syncLayout();

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', syncLayout);
      return () => {
        mediaQuery.removeEventListener('change', syncLayout);
      };
    }

    mediaQuery.addListener(syncLayout);
    return () => {
      mediaQuery.removeListener(syncLayout);
    };
  }, []);

  useEffect(() => {
    if (!isDesktopLayout || renderedPanelMode !== 'modify-humor-flavors') {
      return;
    }

    const sourceColumn = flavorEditorColumnRef.current;
    if (!sourceColumn) {
      setFlavorEditorColumnHeight(0);
      return;
    }

    const syncHeight = () => {
      const measuredHeight = Math.round(sourceColumn.getBoundingClientRect().height);
      if (measuredHeight > 0) {
        setFlavorEditorColumnHeight(measuredHeight);
      }
    };

    syncHeight();
    const frameIds = [];
    for (let index = 0; index < HEIGHT_MEASURE_RETRY_FRAMES; index += 1) {
      frameIds.push(window.requestAnimationFrame(syncHeight));
    }

    window.addEventListener('resize', syncHeight);

    let observer = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(syncHeight);
      observer.observe(sourceColumn);
    }

    return () => {
      for (const frameId of frameIds) {
        window.cancelAnimationFrame(frameId);
      }
      window.removeEventListener('resize', syncHeight);
      observer?.disconnect();
    };
  }, [isDesktopLayout, renderedPanelMode, flavors.length]);

  useEffect(() => {
    if (!isDesktopLayout || renderedPanelMode !== 'modify-humor-flavors') {
      return;
    }

    const sourceColumn = stepEditorColumnRef.current;
    if (!sourceColumn) {
      setStepEditorColumnHeight(0);
      return;
    }

    const syncHeight = () => {
      const measuredHeight = Math.round(sourceColumn.getBoundingClientRect().height);
      if (measuredHeight > 0) {
        setStepEditorColumnHeight(measuredHeight);
      }
    };

    syncHeight();
    const frameIds = [];
    for (let index = 0; index < HEIGHT_MEASURE_RETRY_FRAMES; index += 1) {
      frameIds.push(window.requestAnimationFrame(syncHeight));
    }

    window.addEventListener('resize', syncHeight);

    let observer = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(syncHeight);
      observer.observe(sourceColumn);
    }

    return () => {
      for (const frameId of frameIds) {
        window.cancelAnimationFrame(frameId);
      }
      window.removeEventListener('resize', syncHeight);
      observer?.disconnect();
    };
  }, [isDesktopLayout, renderedPanelMode, steps.length, selectedFlavorId]);

  async function bootstrap() {
    setIsBootLoading(true);
    setErrorMessage('');

    try {
      const [flavorPayload, imagePayload] = await Promise.all([
        requestJson('/api/admin/prompt-chain?resource=flavors', {}, 'Could not load humor flavors.'),
        requestJson('/api/admin/prompt-chain?resource=test-images', {}, 'Could not load test-set images.'),
      ]);

      const nextFlavors = Array.isArray(flavorPayload?.flavors) ? flavorPayload.flavors : [];
      const nextImages = Array.isArray(imagePayload?.images) ? imagePayload.images : [];

      setFlavors(nextFlavors);
      setTestImages(nextImages);
      setSelectedFlavorId(nextFlavors[0] ? String(nextFlavors[0].id) : '');
      setSelectedImageId(nextImages[0] ? String(nextImages[0].id) : '');
      setStatusMessage('');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not load the prompt chain tool.');
      setStatusMessage('');
    } finally {
      setIsBootLoading(false);
    }
  }

  async function refreshFlavors() {
    const payload = await requestJson('/api/admin/prompt-chain?resource=flavors', {}, 'Could not refresh humor flavors.');
    const nextFlavors = Array.isArray(payload?.flavors) ? payload.flavors : [];
    setFlavors(nextFlavors);

    if (!nextFlavors.some((flavor) => String(flavor.id) === selectedFlavorId)) {
      setSelectedFlavorId(nextFlavors[0] ? String(nextFlavors[0].id) : '');
    }
  }

  async function refreshSteps(flavorId) {
    if (!flavorId) {
      return;
    }

    setIsRefreshingSteps(true);

    try {
      const payload = await requestJson(
        `/api/admin/prompt-chain?resource=steps&flavorId=${encodeURIComponent(flavorId)}`,
        {},
        'Could not load humor flavor steps.'
      );

      const nextSteps = Array.isArray(payload?.steps) ? payload.steps : [];
      const nextDraftsById = {};

      for (const step of nextSteps) {
        nextDraftsById[String(step.id)] = stepToDraft(step);
      }

      setSteps(nextSteps);
      setStepDraftsById(nextDraftsById);
    } finally {
      setIsRefreshingSteps(false);
    }
  }

  async function refreshCaptionHistory(flavorId) {
    if (!flavorId) {
      return;
    }

    setIsRefreshingHistory(true);

    try {
      const payload = await requestJson(
        `/api/admin/prompt-chain?resource=captions&flavorId=${encodeURIComponent(flavorId)}&limit=40`,
        {},
        'Could not load generated captions history.'
      );

      setCaptionHistory(Array.isArray(payload?.responses) ? payload.responses : []);
    } finally {
      setIsRefreshingHistory(false);
    }
  }

  async function refreshTestImages() {
    setIsRefreshingImages(true);

    try {
      const payload = await requestJson('/api/admin/prompt-chain?resource=test-images', {}, 'Could not load test-set images.');
      const nextImages = Array.isArray(payload?.images) ? payload.images : [];
      setTestImages(nextImages);
      if (!nextImages.some((image) => String(image.id) === selectedImageId)) {
        setSelectedImageId(nextImages[0] ? String(nextImages[0].id) : '');
      }
    } finally {
      setIsRefreshingImages(false);
    }
  }

  function setFieldError(error) {
    setErrorMessage(error instanceof Error ? error.message : 'An unexpected error occurred.');
  }

  async function handleCreateFlavor(event) {
    event.preventDefault();

    const description = toDisplayText(newFlavorForm.description);
    const slug = toDisplayText(newFlavorForm.slug) ?? slugify(description);

    if (!description || !slug) {
      setErrorMessage('Flavor description and slug are required.');
      return;
    }

    setIsCreatingFlavor(true);
    setErrorMessage('');

    try {
      const payload = await requestJson(
        '/api/admin/prompt-chain',
        {
          method: 'POST',
          body: JSON.stringify({
            resource: 'flavors',
            description,
            slug,
          }),
        },
        'Could not create humor flavor.'
      );

      const createdFlavor = payload?.flavor;
      if (!createdFlavor?.id) {
        throw new Error('Flavor creation succeeded but no flavor id was returned.');
      }

      await refreshFlavors();
      setSelectedFlavorId(String(createdFlavor.id));
      setNewFlavorForm({ description: '', slug: '' });
      setStatusMessage('Humor flavor created.');
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsCreatingFlavor(false);
    }
  }

  async function handleUpdateFlavor(event) {
    event.preventDefault();

    if (!selectedFlavorId) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    const description = toDisplayText(editFlavorForm.description);
    const slug = toDisplayText(editFlavorForm.slug);

    if (!description || !slug) {
      setErrorMessage('Flavor description and slug are required.');
      return;
    }

    setIsSavingFlavor(true);
    setErrorMessage('');

    try {
      await requestJson(
        '/api/admin/prompt-chain',
        {
          method: 'PATCH',
          body: JSON.stringify({
            resource: 'flavors',
            id: selectedFlavorId,
            description,
            slug,
          }),
        },
        'Could not update humor flavor.'
      );

      await refreshFlavors();
      setStatusMessage('Humor flavor updated.');
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsSavingFlavor(false);
    }
  }

  async function handleDeleteFlavor() {
    if (!selectedFlavorId) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    const confirmed = window.confirm('Delete this humor flavor and all of its steps?');
    if (!confirmed) {
      return;
    }

    setIsDeletingFlavor(true);
    setErrorMessage('');

    try {
      await requestJson(
        `/api/admin/prompt-chain?resource=flavors&id=${encodeURIComponent(selectedFlavorId)}`,
        { method: 'DELETE' },
        'Could not delete humor flavor.'
      );

      const nextFlavors = flavors.filter((flavor) => String(flavor.id) !== selectedFlavorId);
      setFlavors(nextFlavors);
      setSelectedFlavorId(nextFlavors[0] ? String(nextFlavors[0].id) : '');
      setStatusMessage('Humor flavor deleted.');
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsDeletingFlavor(false);
    }
  }

  async function handleCreateStep(event) {
    event.preventDefault();

    if (!selectedFlavorId) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    setIsCreatingStep(true);
    setErrorMessage('');

    try {
      await requestJson(
        '/api/admin/prompt-chain',
        {
          method: 'POST',
          body: JSON.stringify({
            resource: 'steps',
            humor_flavor_id: selectedFlavorId,
            ...newStepForm,
          }),
        },
        'Could not create humor flavor step.'
      );

      await refreshSteps(selectedFlavorId);
      setStatusMessage('Humor flavor step created.');
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsCreatingStep(false);
    }
  }

  function handleStepDraftChange(stepId, field, value) {
    setStepDraftsById((previous) => ({
      ...previous,
      [stepId]: {
        ...(previous[stepId] ?? STEP_FORM_DEFAULTS),
        [field]: value,
      },
    }));
  }

  async function handleSaveStep(stepId) {
    if (!selectedFlavorId) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    const draft = stepDraftsById[stepId];
    if (!draft) {
      setErrorMessage('Missing step draft data.');
      return;
    }

    setSavingStepId(stepId);
    setErrorMessage('');

    try {
      await requestJson(
        '/api/admin/prompt-chain',
        {
          method: 'PATCH',
          body: JSON.stringify({
            resource: 'steps',
            id: stepId,
            humor_flavor_id: selectedFlavorId,
            ...draft,
          }),
        },
        'Could not update humor flavor step.'
      );

      await refreshSteps(selectedFlavorId);
      setStatusMessage('Humor flavor step updated.');
    } catch (error) {
      setFieldError(error);
    } finally {
      setSavingStepId('');
    }
  }

  async function handleDeleteStep(stepId) {
    if (!selectedFlavorId) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    const confirmed = window.confirm('Delete this humor flavor step?');
    if (!confirmed) {
      return;
    }

    setDeletingStepId(stepId);
    setErrorMessage('');

    try {
      await requestJson(
        `/api/admin/prompt-chain?resource=steps&id=${encodeURIComponent(stepId)}`,
        { method: 'DELETE' },
        'Could not delete humor flavor step.'
      );

      await refreshSteps(selectedFlavorId);
      setStatusMessage('Humor flavor step deleted.');
    } catch (error) {
      setFieldError(error);
    } finally {
      setDeletingStepId('');
    }
  }

  async function handleMoveStep(stepId, direction) {
    if (!selectedFlavorId) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    const index = steps.findIndex((step) => String(step.id) === stepId);
    const nextIndex = direction === 'up' ? index - 1 : index + 1;

    if (index < 0 || nextIndex < 0 || nextIndex >= steps.length) {
      return;
    }

    const reorderedSteps = [...steps];
    const [currentStep] = reorderedSteps.splice(index, 1);
    reorderedSteps.splice(nextIndex, 0, currentStep);

    setReorderingStepId(stepId);
    setErrorMessage('');

    try {
      const payload = await requestJson(
        '/api/admin/prompt-chain',
        {
          method: 'POST',
          body: JSON.stringify({
            resource: 'reorder-steps',
            flavorId: selectedFlavorId,
            orderedStepIds: reorderedSteps.map((step) => String(step.id)),
          }),
        },
        'Could not reorder humor flavor steps.'
      );

      const nextSteps = Array.isArray(payload?.steps) ? payload.steps : [];
      const nextDraftsById = {};
      for (const step of nextSteps) {
        nextDraftsById[String(step.id)] = stepToDraft(step);
      }

      setSteps(nextSteps);
      setStepDraftsById(nextDraftsById);
      setStatusMessage('Humor flavor steps reordered.');
    } catch (error) {
      setFieldError(error);
    } finally {
      setReorderingStepId('');
    }
  }

  async function handleGenerateCaptions() {
    if (!selectedFlavorId) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    if (!selectedImageId) {
      setErrorMessage('Select a test-set image first.');
      return;
    }

    setIsGeneratingCaptions(true);
    setErrorMessage('');
    setGeneratedCaptions([]);

    try {
      const payload = await requestJson(
        '/api/admin/prompt-chain',
        {
          method: 'POST',
          body: JSON.stringify({
            resource: 'test-captions',
            flavorId: selectedFlavorId,
            imageId: selectedImageId,
          }),
        },
        'Could not generate captions for the selected flavor.'
      );

      const nextCaptions = normalizeGeneratedCaptions(payload?.captions);
      setGeneratedCaptions(nextCaptions);
      setStatusMessage(
        nextCaptions.length > 0
          ? `Generated ${nextCaptions.length} caption${nextCaptions.length === 1 ? '' : 's'} for this humor flavor.`
          : 'Caption generation completed but no captions were returned.'
      );

      void refreshCaptionHistory(selectedFlavorId);
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsGeneratingCaptions(false);
    }
  }

  const isModifyMode = renderedPanelMode === 'modify-humor-flavors';
  const selectedModeIndex = MODE_OPTIONS.findIndex((option) => option.id === activePanelMode);
  const modeContentClassName = `${pageStyles.modeContent} ${
    isModeContentVisible ? pageStyles.modeContentVisible : pageStyles.modeContentHidden
  }`;
  const flavorListColumnStyle =
    isDesktopLayout && flavorEditorColumnHeight > 0 ? { height: `${flavorEditorColumnHeight}px` } : undefined;
  const stepListColumnStyle =
    isDesktopLayout && stepEditorColumnHeight > 0 ? { height: `${stepEditorColumnHeight}px` } : undefined;

  return (
    <section className={styles.root}>
      <div className={styles.messageStack}>
        {statusMessage ? (
          <p className={`${styles.statusMessage} ${isBootLoading ? styles.statusMessageLoading : ''}`}>{statusMessage}</p>
        ) : null}
        {errorMessage ? <p className={styles.errorMessage}>{errorMessage}</p> : null}
      </div>

      {!isBootLoading ? (
        <div className={pageStyles.modeMenuRoot}>
          <div
            className={pageStyles.modeSegmentTrack}
            role="tablist"
            aria-label="Prompt chain mode"
            style={{ '--mode-option-count': MODE_OPTIONS.length }}
          >
            <div className={pageStyles.modeSegmentGrid}>
              <span
                aria-hidden
                className={pageStyles.modeSegmentThumb}
                style={{ transform: `translateX(${Math.max(selectedModeIndex, 0) * 100}%)` }}
              />
              {MODE_OPTIONS.map((option) => {
                const isActive = activePanelMode === option.id;

                return (
                  <button
                    key={option.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`${pageStyles.modeSegmentButton} ${isActive ? pageStyles.modeSegmentButtonActive : ''}`}
                    onClick={() => handleModeChange(option.id)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      <div className={modeContentClassName} style={{ transitionDuration: `${MODE_FADE_DURATION_MS}ms` }}>
        {isModifyMode ? (
          <div className={styles.stackPanels}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div className={styles.titleWithInfo}>
                  <h2 className={styles.panelTitle}>Humor Flavors</h2>
                  <InfoHint
                    label="Humor Flavors Help"
                    description="A humor flavor is the reusable prompt-chain configuration. Select one flavor to edit its metadata and steps."
                  />
                </div>
                <button type="button" className={styles.secondaryButton} onClick={() => void refreshFlavors()}>
                  Refresh
                </button>
              </div>

              <div className={styles.panelSplit}>
                <div className={`${styles.panelColumn} ${styles.fillHeightColumn}`} style={flavorListColumnStyle}>
                  <h3 className={styles.columnTitle}>Flavor List</h3>
                  <div className={styles.flavorList}>
                    {flavors.length > 0 ? (
                      flavors.map((flavor) => {
                        const isSelected = String(flavor.id) === selectedFlavorId;

                        return (
                          <button
                            key={flavor.id}
                            type="button"
                            className={`${styles.flavorRow} ${isSelected ? styles.flavorRowSelected : ''}`}
                            onClick={() => setSelectedFlavorId(String(flavor.id))}
                          >
                            <span className={styles.flavorMain}>{flavor.slug}</span>
                            <span className={styles.flavorSub}>{flavor.description}</span>
                            <span className={styles.flavorId}>id: {flavor.id}</span>
                          </button>
                        );
                      })
                    ) : (
                      <p className={styles.emptyText}>No humor flavors yet.</p>
                    )}
                  </div>
                </div>

                <div className={styles.panelColumn} ref={flavorEditorColumnRef}>
                  <h3 className={styles.columnTitle}>Create / Update Flavor</h3>
                  <form className={styles.form} onSubmit={handleCreateFlavor}>
                    <h4 className={styles.formTitle}>Create Flavor</h4>
                    <label className={styles.fieldLabel} htmlFor="create-flavor-description">Description</label>
                    <textarea
                      id="create-flavor-description"
                      value={newFlavorForm.description}
                      onChange={(event) =>
                        setNewFlavorForm((previous) => ({
                          ...previous,
                          description: event.target.value,
                          slug: previous.slug ? previous.slug : slugify(event.target.value),
                        }))
                      }
                      className={styles.textarea}
                      rows={3}
                      placeholder="What comedic style/persona should this flavor represent?"
                      required
                    />

                    <label className={styles.fieldLabel} htmlFor="create-flavor-slug">Slug</label>
                    <input
                      id="create-flavor-slug"
                      value={newFlavorForm.slug}
                      onChange={(event) =>
                        setNewFlavorForm((previous) => ({
                          ...previous,
                          slug: slugify(event.target.value),
                        }))
                      }
                      className={styles.input}
                      placeholder="short-kebab-case-name"
                      required
                    />

                    <button type="submit" className={styles.primaryButton} disabled={isCreatingFlavor}>
                      {isCreatingFlavor ? 'Creating...' : 'Create Flavor'}
                    </button>
                  </form>

                  <form className={styles.form} onSubmit={handleUpdateFlavor}>
                    <h4 className={styles.formTitle}>Update Selected Flavor</h4>
                    <label className={styles.fieldLabel} htmlFor="edit-flavor-description">Description</label>
                    <textarea
                      id="edit-flavor-description"
                      value={editFlavorForm.description}
                      onChange={(event) =>
                        setEditFlavorForm((previous) => ({
                          ...previous,
                          description: event.target.value,
                        }))
                      }
                      className={styles.textarea}
                      rows={3}
                      placeholder="Describe what this flavor is for"
                      required
                      disabled={!selectedFlavorId}
                    />

                    <label className={styles.fieldLabel} htmlFor="edit-flavor-slug">Slug</label>
                    <input
                      id="edit-flavor-slug"
                      value={editFlavorForm.slug}
                      onChange={(event) =>
                        setEditFlavorForm((previous) => ({
                          ...previous,
                          slug: slugify(event.target.value),
                        }))
                      }
                      className={styles.input}
                      placeholder="short-kebab-case-name"
                      required
                      disabled={!selectedFlavorId}
                    />

                    <div className={styles.formActions}>
                      <button type="submit" className={styles.primaryButton} disabled={!selectedFlavorId || isSavingFlavor}>
                        {isSavingFlavor ? 'Saving...' : 'Save Flavor'}
                      </button>
                      <button
                        type="button"
                        className={styles.dangerButton}
                        disabled={!selectedFlavorId || isDeletingFlavor}
                        onClick={() => void handleDeleteFlavor()}
                      >
                        {isDeletingFlavor ? 'Deleting...' : 'Delete Flavor'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div className={styles.titleWithInfo}>
                  <h2 className={styles.panelTitle}>Humor Flavor Steps</h2>
                  <InfoHint
                    label="Humor Flavor Steps Help"
                    description="Steps execute top-to-bottom. Each step can transform the previous output, so order directly affects caption quality."
                  />
                </div>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={!selectedFlavorId || isRefreshingSteps}
                  onClick={() => void refreshSteps(selectedFlavorId)}
                >
                  {isRefreshingSteps ? 'Refreshing...' : 'Refresh'}
                </button>
              </div>

              <div className={styles.noteWithInfo}>
                <p className={styles.sectionNote}>
                  {selectedFlavor
                    ? `Editing steps for flavor: ${selectedFlavor.slug} (id: ${selectedFlavor.id})`
                    : 'Select a flavor to edit its prompt-chain steps.'}
                </p>
                <InfoHint
                  label="Step Editing Help"
                  description="Use Move Up/Move Down for quick reordering. You can also edit prompts and IDs directly, then click Save Step."
                />
              </div>

              <div className={styles.panelSplit}>
                <div className={`${styles.panelColumn} ${styles.fillHeightColumn}`} style={stepListColumnStyle}>
                  <h3 className={styles.columnTitle}>Current Steps</h3>
                  <div className={styles.stepList}>
                    {steps.length > 0 ? (
                      steps.map((step, index) => {
                        const stepId = String(step.id);
                        const draft = stepDraftsById[stepId] ?? stepToDraft(step);
                        const isSaving = savingStepId === stepId;
                        const isDeleting = deletingStepId === stepId;
                        const isReordering = reorderingStepId === stepId;

                        return (
                          <article key={stepId} className={styles.stepCard}>
                            <div className={styles.stepHeader}>
                              <p className={styles.stepTitle}>Step {step.order_by ?? index + 1}</p>
                              <p className={styles.stepMeta}>id: {step.id}</p>
                            </div>

                            <div className={styles.stepActionsInline}>
                              <button
                                type="button"
                                className={styles.secondaryButton}
                                onClick={() => void handleMoveStep(stepId, 'up')}
                                disabled={index === 0 || Boolean(reorderingStepId)}
                              >
                                ↑ Move Up
                              </button>
                              <button
                                type="button"
                                className={styles.secondaryButton}
                                onClick={() => void handleMoveStep(stepId, 'down')}
                                disabled={index === steps.length - 1 || Boolean(reorderingStepId)}
                              >
                                ↓ Move Down
                              </button>
                            </div>

                            <div className={styles.gridFields}>
                              <div>
                                <label className={styles.fieldLabel} htmlFor={`step-order-${stepId}`}>Order</label>
                                <input
                                  id={`step-order-${stepId}`}
                                  className={styles.input}
                                  value={draft.order_by}
                                  onChange={(event) => handleStepDraftChange(stepId, 'order_by', event.target.value)}
                                  placeholder="Order"
                                />
                              </div>
                              <div>
                                <label className={styles.fieldLabel} htmlFor={`step-temp-${stepId}`}>Temperature</label>
                                <input
                                  id={`step-temp-${stepId}`}
                                  className={styles.input}
                                  value={draft.llm_temperature}
                                  onChange={(event) => handleStepDraftChange(stepId, 'llm_temperature', event.target.value)}
                                  placeholder="e.g. 0.7"
                                />
                              </div>
                              <div>
                                <label className={styles.fieldLabel} htmlFor={`step-model-${stepId}`}>LLM Model Id</label>
                                <input
                                  id={`step-model-${stepId}`}
                                  className={styles.input}
                                  value={draft.llm_model_id}
                                  onChange={(event) => handleStepDraftChange(stepId, 'llm_model_id', event.target.value)}
                                  placeholder="Model Id"
                                />
                              </div>
                              <div>
                                <label className={styles.fieldLabel} htmlFor={`step-type-${stepId}`}>Step Type Id</label>
                                <input
                                  id={`step-type-${stepId}`}
                                  className={styles.input}
                                  value={draft.humor_flavor_step_type_id}
                                  onChange={(event) => handleStepDraftChange(stepId, 'humor_flavor_step_type_id', event.target.value)}
                                  placeholder="Step Type Id"
                                />
                              </div>
                              <div>
                                <label className={styles.fieldLabel} htmlFor={`step-input-${stepId}`}>Input Type Id</label>
                                <input
                                  id={`step-input-${stepId}`}
                                  className={styles.input}
                                  value={draft.llm_input_type_id}
                                  onChange={(event) => handleStepDraftChange(stepId, 'llm_input_type_id', event.target.value)}
                                  placeholder="Input Type Id"
                                />
                              </div>
                              <div>
                                <label className={styles.fieldLabel} htmlFor={`step-output-${stepId}`}>Output Type Id</label>
                                <input
                                  id={`step-output-${stepId}`}
                                  className={styles.input}
                                  value={draft.llm_output_type_id}
                                  onChange={(event) => handleStepDraftChange(stepId, 'llm_output_type_id', event.target.value)}
                                  placeholder="Output Type Id"
                                />
                              </div>
                            </div>

                            <label className={styles.fieldLabel} htmlFor={`step-description-${stepId}`}>Description</label>
                            <input
                              id={`step-description-${stepId}`}
                              className={styles.input}
                              value={draft.description}
                              onChange={(event) => handleStepDraftChange(stepId, 'description', event.target.value)}
                              placeholder="What this step does"
                            />

                            <label className={styles.fieldLabel} htmlFor={`step-system-${stepId}`}>System Prompt</label>
                            <textarea
                              id={`step-system-${stepId}`}
                              className={styles.textarea}
                              rows={4}
                              value={draft.llm_system_prompt}
                              onChange={(event) => handleStepDraftChange(stepId, 'llm_system_prompt', event.target.value)}
                              placeholder="Instruction for the model's behavior in this step"
                            />

                            <label className={styles.fieldLabel} htmlFor={`step-user-${stepId}`}>User Prompt</label>
                            <textarea
                              id={`step-user-${stepId}`}
                              className={styles.textarea}
                              rows={3}
                              value={draft.llm_user_prompt}
                              onChange={(event) => handleStepDraftChange(stepId, 'llm_user_prompt', event.target.value)}
                              placeholder="Prompt template that uses prior step output"
                            />

                            <div className={styles.formActions}>
                              <button
                                type="button"
                                className={styles.primaryButton}
                                onClick={() => void handleSaveStep(stepId)}
                                disabled={isSaving || isDeleting || isReordering}
                              >
                                {isSaving ? 'Saving...' : 'Save Step'}
                              </button>
                              <button
                                type="button"
                                className={styles.dangerButton}
                                onClick={() => void handleDeleteStep(stepId)}
                                disabled={isSaving || isDeleting || isReordering}
                              >
                                {isDeleting ? 'Deleting...' : 'Delete Step'}
                              </button>
                            </div>
                          </article>
                        );
                      })
                    ) : (
                      <p className={styles.emptyText}>No steps found for this flavor.</p>
                    )}
                  </div>
                </div>

                <div className={styles.panelColumn} ref={stepEditorColumnRef}>
                  <h3 className={styles.columnTitle}>Create Step</h3>
                  <form className={styles.form} onSubmit={handleCreateStep}>
                    <h4 className={styles.formTitle}>Create Step</h4>
                    <div className={styles.gridFields}>
                      <div>
                        <label className={styles.fieldLabel} htmlFor="new-step-order">Order</label>
                        <input
                          id="new-step-order"
                          value={newStepForm.order_by}
                          onChange={(event) => setNewStepForm((previous) => ({ ...previous, order_by: event.target.value }))}
                          className={styles.input}
                          placeholder="Auto (or 1, 2, 3...)"
                        />
                      </div>
                      <div>
                        <label className={styles.fieldLabel} htmlFor="new-step-temp">Temperature</label>
                        <input
                          id="new-step-temp"
                          value={newStepForm.llm_temperature}
                          onChange={(event) => setNewStepForm((previous) => ({ ...previous, llm_temperature: event.target.value }))}
                          className={styles.input}
                          placeholder="e.g. 0.7"
                        />
                      </div>
                      <div>
                        <label className={styles.fieldLabel} htmlFor="new-step-model">LLM Model Id</label>
                        <input
                          id="new-step-model"
                          value={newStepForm.llm_model_id}
                          onChange={(event) => setNewStepForm((previous) => ({ ...previous, llm_model_id: event.target.value }))}
                          className={styles.input}
                          placeholder="e.g. 5"
                          required
                        />
                      </div>
                      <div>
                        <label className={styles.fieldLabel} htmlFor="new-step-step-type">Step Type Id</label>
                        <input
                          id="new-step-step-type"
                          value={newStepForm.humor_flavor_step_type_id}
                          onChange={(event) =>
                            setNewStepForm((previous) => ({ ...previous, humor_flavor_step_type_id: event.target.value }))
                          }
                          className={styles.input}
                          placeholder="e.g. 3"
                          required
                        />
                      </div>
                      <div>
                        <label className={styles.fieldLabel} htmlFor="new-step-input-type">Input Type Id</label>
                        <input
                          id="new-step-input-type"
                          value={newStepForm.llm_input_type_id}
                          onChange={(event) => setNewStepForm((previous) => ({ ...previous, llm_input_type_id: event.target.value }))}
                          className={styles.input}
                          placeholder="e.g. 2"
                          required
                        />
                      </div>
                      <div>
                        <label className={styles.fieldLabel} htmlFor="new-step-output-type">Output Type Id</label>
                        <input
                          id="new-step-output-type"
                          value={newStepForm.llm_output_type_id}
                          onChange={(event) => setNewStepForm((previous) => ({ ...previous, llm_output_type_id: event.target.value }))}
                          className={styles.input}
                          placeholder="e.g. 2"
                          required
                        />
                      </div>
                    </div>

                    <label className={styles.fieldLabel} htmlFor="new-step-description">Description</label>
                    <input
                      id="new-step-description"
                      value={newStepForm.description}
                      onChange={(event) => setNewStepForm((previous) => ({ ...previous, description: event.target.value }))}
                      className={styles.input}
                      placeholder="Summarize this step's purpose"
                    />

                    <label className={styles.fieldLabel} htmlFor="new-step-system-prompt">System Prompt</label>
                    <textarea
                      id="new-step-system-prompt"
                      value={newStepForm.llm_system_prompt}
                      onChange={(event) => setNewStepForm((previous) => ({ ...previous, llm_system_prompt: event.target.value }))}
                      className={styles.textarea}
                      rows={5}
                      placeholder="Instruction for the model's behavior in this step"
                      required
                    />

                    <label className={styles.fieldLabel} htmlFor="new-step-user-prompt">User Prompt</label>
                    <textarea
                      id="new-step-user-prompt"
                      value={newStepForm.llm_user_prompt}
                      onChange={(event) => setNewStepForm((previous) => ({ ...previous, llm_user_prompt: event.target.value }))}
                      className={styles.textarea}
                      rows={4}
                      placeholder="Prompt template that consumes previous output"
                      required
                    />

                    <button type="submit" className={styles.primaryButton} disabled={!selectedFlavorId || isCreatingStep}>
                      {isCreatingStep ? 'Creating Step...' : 'Create Step'}
                    </button>
                  </form>
                </div>
              </div>
            </section>
          </div>
        ) : (
          <div className={styles.stackPanels}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div className={styles.titleWithInfo}>
                  <h2 className={styles.panelTitle}>Test Flavor with Image Test Set</h2>
                  <InfoHint
                    label="Flavor Testing Help"
                    description="Choose one shared test image, then run caption generation using the selected flavor's prompt chain through the API pipeline."
                    align="right"
                  />
                </div>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => void refreshTestImages()}
                  disabled={isRefreshingImages}
                >
                  {isRefreshingImages ? 'Refreshing...' : 'Refresh Images'}
                </button>
              </div>

              <div className={styles.panelSplit}>
                <div className={styles.panelColumn}>
                  <h3 className={styles.columnTitle}>Run a Test</h3>
                  <label className={styles.fieldLabel} htmlFor="test-image-select">Select Test-Set Image</label>
                  <select
                    id="test-image-select"
                    value={selectedImageId}
                    onChange={(event) => setSelectedImageId(event.target.value)}
                    className={styles.select}
                    disabled={testImages.length === 0}
                  >
                    {testImages.length > 0 ? (
                      testImages.map((image) => {
                        const imageDescription =
                          toDisplayText(image.image_description) ?? toDisplayText(image.additional_context) ?? '[no description]';

                        return (
                          <option key={image.id} value={String(image.id)}>
                            {image.id} - {imageDescription.slice(0, 80)}
                          </option>
                        );
                      })
                    ) : (
                      <option value="">No test-set images available</option>
                    )}
                  </select>

                  {selectedImage?.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={selectedImage.url} alt="Selected test set image" className={styles.previewImage} />
                  ) : (
                    <p className={styles.emptyText}>No image preview available.</p>
                  )}

                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={() => void handleGenerateCaptions()}
                    disabled={!selectedFlavorId || !selectedImageId || isGeneratingCaptions}
                  >
                    {isGeneratingCaptions ? 'Generating Captions...' : 'Generate Captions with Selected Flavor'}
                  </button>
                </div>

                <div className={styles.panelColumn}>
                  <h3 className={styles.columnTitle}>Generated Captions</h3>
                  <div className={styles.generatedList}>
                    {generatedCaptions.length > 0 ? (
                      generatedCaptions.map((caption, index) => (
                        <article key={`${index}-${extractCaptionText(caption)}`} className={styles.generatedCard}>
                          <p className={styles.generatedLabel}>Caption {index + 1}</p>
                          <p className={styles.generatedText}>{extractCaptionText(caption)}</p>
                        </article>
                      ))
                    ) : (
                      <p className={styles.emptyText}>Generated captions will appear here after a successful test run.</p>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div className={styles.titleWithInfo}>
                  <h2 className={styles.panelTitle}>Generated Captions History by Flavor</h2>
                  <InfoHint
                    label="Caption History Help"
                    description="This reads recent stored model responses linked to the selected humor flavor, so you can audit outputs over time."
                    align="right"
                  />
                </div>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={!selectedFlavorId || isRefreshingHistory}
                  onClick={() => void refreshCaptionHistory(selectedFlavorId)}
                >
                  {isRefreshingHistory ? 'Refreshing...' : 'Refresh'}
                </button>
              </div>

              <div className={styles.noteWithInfo}>
                <p className={styles.sectionNote}>
                  {selectedFlavor
                    ? `Showing latest stored responses for flavor ${selectedFlavor.slug} (id: ${selectedFlavor.id}).`
                    : 'Select a flavor to read its generated captions.'}
                </p>
                <InfoHint
                  label="Stored Response Help"
                  description="Each row is a stored model response record. It may include intermediate step outputs, not just final captions."
                  align="right"
                />
              </div>

              <div className={styles.historyList}>
                {captionHistory.length > 0 ? (
                  captionHistory.map((row) => (
                    <article key={row.id} className={styles.historyCard}>
                      <p className={styles.historyMeta}>
                        response id: {row.id} | step id: {row.humor_flavor_step_id ?? '—'} |{' '}
                        {row.created_datetime_utc ? new Date(row.created_datetime_utc).toLocaleString() : '—'}
                      </p>
                      <pre className={styles.historyText}>{extractHistoryText(row.llm_model_response)}</pre>
                    </article>
                  ))
                ) : (
                  <p className={styles.emptyText}>No stored generated captions found for this flavor yet.</p>
                )}
              </div>
            </section>
          </div>
        )}
      </div>

      {isBootLoading ? <p className={styles.loadingText}>Loading data...</p> : null}
    </section>
  );
}

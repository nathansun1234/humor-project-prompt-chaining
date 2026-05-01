'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './PromptChainTool.module.css';
import pageStyles from '../protected.module.css';

const CAPTION_TEXT_KEYS = ['caption', 'content', 'text', 'title', 'generated_caption', 'caption_text'];
const MODE_OPTIONS = [
  { id: 'modify-humor-flavor', label: 'Modify Humor Flavor' },
  { id: 'test-humor-flavor', label: 'Test Humor Flavor' },
];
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

export default function PromptChainTool() {
  const modeTransitionTimeoutRef = useRef(null);
  const activeModalPanelRef = useRef(null);
  const createFlavorButtonRef = useRef(null);
  const duplicateFlavorButtonRef = useRef(null);
  const flavorSelectorButtonRef = useRef(null);
  const selectImageButtonRef = useRef(null);
  const createStepButtonRef = useRef(null);
  const [flavors, setFlavors] = useState([]);
  const [selectedFlavorId, setSelectedFlavorId] = useState('');
  const [steps, setSteps] = useState([]);
  const [stepBaselineById, setStepBaselineById] = useState({});
  const [stepOrderBaselineIds, setStepOrderBaselineIds] = useState([]);
  const [stepDraftsById, setStepDraftsById] = useState({});
  const [captionHistory, setCaptionHistory] = useState([]);
  const [testImages, setTestImages] = useState([]);
  const [selectedImageId, setSelectedImageId] = useState('');
  const [generatedCaptions, setGeneratedCaptions] = useState([]);
  const [flavorSearchTerm, setFlavorSearchTerm] = useState('');

  const [newFlavorForm, setNewFlavorForm] = useState({ description: '', slug: '' });
  const [editFlavorForm, setEditFlavorForm] = useState({ description: '', slug: '' });
  const [duplicateFlavorForm, setDuplicateFlavorForm] = useState({ description: '', slug: '' });
  const [newStepForm, setNewStepForm] = useState(STEP_FORM_DEFAULTS);

  const [isBootLoading, setIsBootLoading] = useState(true);
  const [isRefreshingFlavors, setIsRefreshingFlavors] = useState(false);
  const [isRefreshingSteps, setIsRefreshingSteps] = useState(false);
  const [isRefreshingHistory, setIsRefreshingHistory] = useState(false);
  const [isRefreshingImages, setIsRefreshingImages] = useState(false);
  const [isCreatingFlavor, setIsCreatingFlavor] = useState(false);
  const [isDuplicatingFlavor, setIsDuplicatingFlavor] = useState(false);
  const [isSavingFlavor, setIsSavingFlavor] = useState(false);
  const [isDeletingFlavor, setIsDeletingFlavor] = useState(false);
  const [isCreatingStep, setIsCreatingStep] = useState(false);
  const [isSavingAllChanges, setIsSavingAllChanges] = useState(false);
  const [savingStepId, setSavingStepId] = useState('');
  const [deletingStepId, setDeletingStepId] = useState('');
  const [isGeneratingCaptions, setIsGeneratingCaptions] = useState(false);

  const [errorMessage, setErrorMessage] = useState('');
  const [activePanelMode, setActivePanelMode] = useState('modify-humor-flavor');
  const [renderedPanelMode, setRenderedPanelMode] = useState('modify-humor-flavor');
  const [isModeContentVisible, setIsModeContentVisible] = useState(true);
  const [activeModal, setActiveModal] = useState(null);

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

      setActiveModal(null);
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
      setStepBaselineById({});
      setStepOrderBaselineIds([]);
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
    if (!activeModal) {
      return;
    }

    const handlePointerDown = (event) => {
      const target = event.target;
      if (
        activeModalPanelRef.current?.contains(target) ||
        createFlavorButtonRef.current?.contains(target) ||
        duplicateFlavorButtonRef.current?.contains(target) ||
        flavorSelectorButtonRef.current?.contains(target) ||
        selectImageButtonRef.current?.contains(target) ||
        createStepButtonRef.current?.contains(target)
      ) {
        return;
      }
      setActiveModal(null);
    };

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setActiveModal(null);
      }
    };

    const scrollY = window.scrollY;
    const previousBodyOverflow = document.body.style.overflow;
    const previousBodyPosition = document.body.style.position;
    const previousBodyTop = document.body.style.top;
    const previousBodyWidth = document.body.style.width;
    const previousHtmlOverflow = document.documentElement.style.overflow;

    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = '100%';
    document.documentElement.style.overflow = 'hidden';
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleEscape);

    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.position = previousBodyPosition;
      document.body.style.top = previousBodyTop;
      document.body.style.width = previousBodyWidth;
      document.documentElement.style.overflow = previousHtmlOverflow;
      window.scrollTo(0, scrollY);
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [activeModal]);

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
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not load the prompt chain tool.');
    } finally {
      setIsBootLoading(false);
    }
  }

  async function refreshFlavors() {
    setIsRefreshingFlavors(true);

    try {
      const payload = await requestJson('/api/admin/prompt-chain?resource=flavors', {}, 'Could not refresh humor flavors.');
      const nextFlavors = Array.isArray(payload?.flavors) ? payload.flavors : [];
      setFlavors(nextFlavors);

      if (!nextFlavors.some((flavor) => String(flavor.id) === selectedFlavorId)) {
        setSelectedFlavorId(nextFlavors[0] ? String(nextFlavors[0].id) : '');
      }
    } finally {
      setIsRefreshingFlavors(false);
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
      const nextBaselineById = {};
      const nextDraftsById = {};

      for (const step of nextSteps) {
        const stepId = String(step.id);
        nextBaselineById[stepId] = step;
        nextDraftsById[stepId] = stepToDraft(step);
      }

      setSteps(nextSteps);
      setStepBaselineById(nextBaselineById);
      setStepOrderBaselineIds(nextSteps.map((step) => String(step.id)));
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
      setActiveModal(null);
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsCreatingFlavor(false);
    }
  }

  function handleOpenDuplicateFlavorModal() {
    if (!selectedFlavor) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    const baseDescription =
      toDisplayText(selectedFlavor.description) ?? `${toDisplayText(selectedFlavor.slug) ?? 'humor-flavor'} copy`;
    const initialDescription = `${baseDescription} Copy`;
    const initialSlug = slugify(`${toDisplayText(selectedFlavor.slug) ?? initialDescription}-copy`);

    setDuplicateFlavorForm({
      description: initialDescription,
      slug: initialSlug,
    });
    setActiveModal('duplicate-flavor');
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
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsDeletingFlavor(false);
    }
  }

  async function handleDuplicateFlavor(event) {
    event.preventDefault();

    if (!selectedFlavorId) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    const description = toDisplayText(duplicateFlavorForm.description);
    const slug = toDisplayText(duplicateFlavorForm.slug) ?? slugify(description);

    if (!description || !slug) {
      setErrorMessage('A unique flavor name and slug are required.');
      return;
    }

    setIsDuplicatingFlavor(true);
    setErrorMessage('');

    try {
      const payload = await requestJson(
        '/api/admin/prompt-chain',
        {
          method: 'POST',
          body: JSON.stringify({
            resource: 'duplicate-flavor',
            sourceFlavorId: selectedFlavorId,
            description,
            slug,
          }),
        },
        'Could not duplicate humor flavor.'
      );

      const duplicatedFlavor = payload?.flavor;
      if (!duplicatedFlavor?.id) {
        throw new Error('Flavor duplication succeeded but no flavor id was returned.');
      }

      await refreshFlavors();
      setSelectedFlavorId(String(duplicatedFlavor.id));
      setActiveModal(null);
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsDuplicatingFlavor(false);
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
      setActiveModal(null);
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
    } catch (error) {
      setFieldError(error);
    } finally {
      setDeletingStepId('');
    }
  }

  function handleMoveStep(stepId, direction) {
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

    setErrorMessage('');
    setSteps(reorderedSteps.map((step, stepIndex) => ({ ...step, order_by: stepIndex + 1 })));
    setStepDraftsById((previousDrafts) => {
      const nextDrafts = { ...previousDrafts };

      reorderedSteps.forEach((step, stepIndex) => {
        const nextStepId = String(step.id);
        nextDrafts[nextStepId] = {
          ...(nextDrafts[nextStepId] ?? stepToDraft(step)),
          order_by: String(stepIndex + 1),
        };
      });

      return nextDrafts;
    });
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

      void refreshCaptionHistory(selectedFlavorId);
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsGeneratingCaptions(false);
    }
  }

  function handleRevertAllChanges() {
    if (selectedFlavor) {
      setEditFlavorForm({
        description: String(selectedFlavor.description ?? ''),
        slug: String(selectedFlavor.slug ?? ''),
      });
    }

    const nextDraftsById = {};
    const revertedSteps = stepOrderBaselineIds
      .map((stepId) => stepBaselineById[stepId])
      .filter(Boolean);

    for (const step of revertedSteps) {
      nextDraftsById[String(step.id)] = stepToDraft(step);
    }

    setSteps(revertedSteps);
    setStepDraftsById(nextDraftsById);
    setErrorMessage('');
  }

  async function handleSaveAllChanges() {
    if (!selectedFlavorId) {
      setErrorMessage('Select a humor flavor first.');
      return;
    }

    if (!hasFlavorFormChanges && dirtyStepIds.length === 0 && !hasStepOrderChanges) {
      return;
    }

    setIsSavingAllChanges(true);
    setErrorMessage('');

    try {
      if (hasFlavorFormChanges) {
        const description = toDisplayText(editFlavorForm.description);
        const slug = toDisplayText(editFlavorForm.slug);

        if (!description || !slug) {
          setErrorMessage('Flavor description and slug are required.');
          return;
        }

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
      }

      if (hasStepOrderChanges) {
        await requestJson(
          '/api/admin/prompt-chain',
          {
            method: 'POST',
            body: JSON.stringify({
              resource: 'reorder-steps',
              flavorId: selectedFlavorId,
              orderedStepIds: steps.map((step) => String(step.id)),
            }),
          },
          'Could not reorder humor flavor steps.'
        );
      }

      for (const stepId of dirtyStepIds) {
        const draft = stepDraftsById[stepId];
        if (!draft) {
          continue;
        }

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
      }

      await Promise.all([
        refreshFlavors(),
        refreshSteps(selectedFlavorId),
      ]);
    } catch (error) {
      setFieldError(error);
    } finally {
      setIsSavingAllChanges(false);
    }
  }

  const isModifyMode = renderedPanelMode === 'modify-humor-flavor';
  const isTestMode = renderedPanelMode === 'test-humor-flavor';
  const selectedModeIndex = MODE_OPTIONS.findIndex((option) => option.id === activePanelMode);
  const modeContentClassName = `${pageStyles.modeContent} ${
    isModeContentVisible ? pageStyles.modeContentVisible : pageStyles.modeContentHidden
  }`;
  const normalizedFlavorSearchTerm = flavorSearchTerm.trim().toLowerCase();
  const filteredFlavors = normalizedFlavorSearchTerm
    ? flavors.filter((flavor) => {
        const slug = toDisplayText(flavor.slug)?.toLowerCase() ?? '';
        const description = toDisplayText(flavor.description)?.toLowerCase() ?? '';
        const id = String(flavor.id ?? '');

        return (
          slug.includes(normalizedFlavorSearchTerm) ||
          description.includes(normalizedFlavorSearchTerm) ||
          id.includes(normalizedFlavorSearchTerm)
        );
      })
    : flavors;
  const selectedFlavorBubbleText = selectedFlavor
    ? `${selectedFlavor.slug} (id: ${selectedFlavor.id})`
    : 'No flavor selected';
  const hasFlavorFormChanges = Boolean(
    selectedFlavor &&
      (
        editFlavorForm.description !== String(selectedFlavor.description ?? '') ||
        editFlavorForm.slug !== String(selectedFlavor.slug ?? '')
      )
  );
  const dirtyStepIds = steps
    .map((step) => {
      const stepId = String(step.id);
      const draft = stepDraftsById[stepId] ?? stepToDraft(step);
      const originalDraft = stepToDraft(stepBaselineById[stepId] ?? step);
      const hasChanges = Object.keys(originalDraft).some((field) => draft[field] !== originalDraft[field]);

      return hasChanges ? stepId : null;
    })
    .filter(Boolean);
  const currentStepOrderIds = steps.map((step) => String(step.id));
  const hasStepOrderChanges =
    currentStepOrderIds.length !== stepOrderBaselineIds.length ||
    currentStepOrderIds.some((stepId, index) => stepId !== stepOrderBaselineIds[index]);
  const hasAnyUnsavedChanges = hasFlavorFormChanges || dirtyStepIds.length > 0 || hasStepOrderChanges;
  const renderFlavorSelectorPanel = () => (
    <section className={`${styles.panel} ${styles.flavorSelectorPanel}`}>
      <div className={styles.panelHeader}>
        <h2 className={styles.panelTitle}>Select Humor Flavor</h2>
        <div className={styles.panelHeaderActions}>
          <button
            ref={createFlavorButtonRef}
            type="button"
            className={styles.primaryButton}
            onClick={() => setActiveModal('create-flavor')}
            disabled={isCreatingFlavor}
          >
            Add Flavor
          </button>
          <button
            ref={duplicateFlavorButtonRef}
            type="button"
            className={styles.primaryButton}
            onClick={handleOpenDuplicateFlavorModal}
            disabled={!selectedFlavorId || isDuplicatingFlavor}
          >
            {isDuplicatingFlavor ? 'Duplicating...' : 'Duplicate Selected'}
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => void refreshFlavors()}
            disabled={isRefreshingFlavors}
          >
            {isRefreshingFlavors ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      <div className={styles.panelColumn}>
        <div className={styles.flavorSearchHeader}>
          <label className={styles.fieldLabel} htmlFor="flavor-search-input">Search Flavors</label>
          <p className={styles.sectionNote}>
            {selectedFlavor
              ? `Selected flavor: ${selectedFlavor.slug} (id: ${selectedFlavor.id})`
              : 'Select a flavor to make it active in Modify/Test tabs.'}
          </p>
        </div>
        <input
          id="flavor-search-input"
          value={flavorSearchTerm}
          onChange={(event) => setFlavorSearchTerm(event.target.value)}
          className={styles.input}
          placeholder="Search by slug, description, or id"
        />
        <div className={styles.flavorList}>
          {filteredFlavors.length > 0 ? (
            filteredFlavors.map((flavor) => {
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
          ) : flavorSearchTerm.trim() ? (
            <p className={styles.emptyText}>No flavors match your search.</p>
          ) : (
            <p className={styles.emptyText}>No humor flavors yet.</p>
          )}
        </div>
      </div>
    </section>
  );

  return (
    <section className={styles.root}>
      <div className={styles.messageStack}>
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
                <h2 className={styles.panelTitle}>Update Selected Flavor</h2>
              </div>

              <form className={styles.form} onSubmit={handleUpdateFlavor}>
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

                <div className={`${styles.formActions} ${styles.centeredFormActions}`}>
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    disabled={!selectedFlavorId || !hasFlavorFormChanges || isSavingFlavor || isSavingAllChanges}
                  >
                    {isSavingFlavor ? 'Saving...' : 'Save Changes'}
                  </button>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={handleOpenDuplicateFlavorModal}
                    disabled={!selectedFlavorId || isDuplicatingFlavor}
                  >
                    {isDuplicatingFlavor ? 'Duplicating...' : 'Duplicate Flavor'}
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
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>Modify Humor Flavor</h2>
                <div className={styles.panelHeaderActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={!selectedFlavorId || isRefreshingSteps}
                    onClick={() => void refreshSteps(selectedFlavorId)}
                  >
                    {isRefreshingSteps ? 'Refreshing...' : 'Refresh'}
                  </button>
                  <button
                    ref={createStepButtonRef}
                    type="button"
                    className={styles.primaryButton}
                    onClick={() => setActiveModal('create-step')}
                    disabled={!selectedFlavorId}
                  >
                    Create Step
                  </button>
                </div>
              </div>

              <p className={styles.sectionNote}>Use Move Up/Move Down for quick reordering, then save individual steps.</p>

              <div className={styles.panelColumn}>
                <h3 className={styles.columnTitle}>Current Steps</h3>
                <div className={styles.stepList}>
                  {steps.length > 0 ? (
                    steps.map((step, index) => {
                      const stepId = String(step.id);
                      const draft = stepDraftsById[stepId] ?? stepToDraft(step);
                      const hasStepChanges = dirtyStepIds.includes(stepId);
                      const isSaving = savingStepId === stepId;
                      const isDeleting = deletingStepId === stepId;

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
                              onClick={() => handleMoveStep(stepId, 'up')}
                              disabled={index === 0}
                            >
                              ↑ Move Up
                            </button>
                            <button
                              type="button"
                              className={styles.secondaryButton}
                              onClick={() => handleMoveStep(stepId, 'down')}
                              disabled={index === steps.length - 1}
                            >
                              ↓ Move Down
                            </button>
                          </div>

                          <div className={styles.stepEditGrid}>
                            <div className={`${styles.stepFieldStack} ${styles.stepTechnicalStack}`}>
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

                            <div className={`${styles.stepFieldStack} ${styles.stepPromptStack}`}>
                              <div className={styles.stepPromptDescription}>
                                <label className={styles.fieldLabel} htmlFor={`step-description-${stepId}`}>Description</label>
                                <input
                                  id={`step-description-${stepId}`}
                                  className={styles.input}
                                  value={draft.description}
                                  onChange={(event) => handleStepDraftChange(stepId, 'description', event.target.value)}
                                  placeholder="What this step does"
                                />
                              </div>
                              <div className={styles.stepPromptSystem}>
                                <label className={styles.fieldLabel} htmlFor={`step-system-${stepId}`}>System Prompt</label>
                                <textarea
                                  id={`step-system-${stepId}`}
                                  className={styles.textarea}
                                  rows={6}
                                  value={draft.llm_system_prompt}
                                  onChange={(event) => handleStepDraftChange(stepId, 'llm_system_prompt', event.target.value)}
                                  placeholder="Instruction for the model's behavior in this step"
                                />
                              </div>
                              <div className={styles.stepPromptUser}>
                                <label className={styles.fieldLabel} htmlFor={`step-user-${stepId}`}>User Prompt</label>
                                <textarea
                                  id={`step-user-${stepId}`}
                                  className={styles.textarea}
                                  rows={5}
                                  value={draft.llm_user_prompt}
                                  onChange={(event) => handleStepDraftChange(stepId, 'llm_user_prompt', event.target.value)}
                                  placeholder="Prompt template that uses prior step output"
                                />
                              </div>
                            </div>
                          </div>

                          <div className={`${styles.formActions} ${styles.stepSaveActions}`}>
                            <button
                              type="button"
                              className={styles.primaryButton}
                              onClick={() => void handleSaveStep(stepId)}
                              disabled={!hasStepChanges || isSaving || isDeleting || isSavingAllChanges}
                            >
                              {isSaving ? 'Saving...' : 'Save Changes'}
                            </button>
                            <button
                              type="button"
                              className={styles.dangerButton}
                              onClick={() => void handleDeleteStep(stepId)}
                              disabled={isSaving || isDeleting}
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
            </section>
          </div>
        ) : null}

        {isTestMode ? (
          <div className={styles.stackPanels}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>Test Humor Flavor with Image Test Set</h2>
              </div>

              <div className={styles.panelSplit}>
                <div className={styles.panelColumn}>
                  <div className={styles.testImageLabelRow}>
                    <label className={styles.fieldLabel} htmlFor="open-test-image-picker">Select Test-Set Image</label>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => void refreshTestImages()}
                      disabled={isRefreshingImages}
                    >
                      {isRefreshingImages ? 'Refreshing...' : 'Refresh'}
                    </button>
                  </div>
                  <button
                    id="open-test-image-picker"
                    ref={selectImageButtonRef}
                    type="button"
                    className={`${styles.secondaryButton} ${styles.fullWidthButton}`}
                    onClick={() => setActiveModal('select-test-image')}
                    disabled={testImages.length === 0}
                  >
                    {testImages.length === 0 ? 'No test-set images available' : 'Select Image'}
                  </button>

                  <p className={styles.sectionNote}>
                    {selectedImage
                      ? `Selected image id: ${selectedImage.id}`
                      : 'No test-set image selected.'}
                  </p>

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
                <h2 className={styles.panelTitle}>Flavor Output History</h2>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={!selectedFlavorId || isRefreshingHistory}
                  onClick={() => void refreshCaptionHistory(selectedFlavorId)}
                >
                  {isRefreshingHistory ? 'Refreshing...' : 'Refresh'}
                </button>
              </div>

              <div className={styles.historyList}>
                {captionHistory.length > 0 ? (
                  captionHistory.map((row) => (
                    <article key={row.id} className={styles.historyCard}>
                      <div className={styles.historyRunHeader}>
                        <p className={styles.historyRunLabel}>
                          {row.created_datetime_utc ? new Date(row.created_datetime_utc).toLocaleString() : 'Unknown timestamp'}
                        </p>
                      </div>
                      <p className={styles.historyMeta}>
                        response id: {row.id} | step id: {row.humor_flavor_step_id ?? '—'}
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
        ) : null}
      </div>

      {!isBootLoading && (isModifyMode || isTestMode) ? (
        <button
          ref={flavorSelectorButtonRef}
          type="button"
          className={styles.currentFlavorButton}
          onClick={() => setActiveModal('select-flavor')}
        >
          <span className={styles.currentFlavorLabel}>Selected Flavor:</span>
          <span className={styles.currentFlavorValue}>{selectedFlavorBubbleText}</span>
        </button>
      ) : null}

	      {activeModal === 'select-flavor' ? (
        <div className={styles.createStepModalRoot} role="dialog" aria-modal="true" aria-label="Select or add humor flavor">
          <button
            type="button"
            aria-label="Close flavor selector"
            className={styles.createStepModalBackdrop}
            onClick={() => setActiveModal(null)}
          />
          <div className={styles.flavorSelectorModalContainer}>
            <div className={styles.flavorSelectorPanelWrap} ref={activeModalPanelRef}>
              <button
                type="button"
                aria-label="Close flavor selector"
                className={styles.modalCloseButton}
                onClick={() => setActiveModal(null)}
              >
                ×
              </button>
              {renderFlavorSelectorPanel()}
            </div>
          </div>
        </div>
      ) : null}

      {hasAnyUnsavedChanges ? (
        <div className={styles.floatingChangeActions}>
          <button
            type="button"
            className={styles.saveAllChangesButton}
            onClick={() => void handleSaveAllChanges()}
            disabled={isSavingAllChanges}
          >
            {isSavingAllChanges ? 'Saving Changes...' : 'Save All Changes'}
          </button>
          <button
            type="button"
            className={styles.revertAllChangesButton}
            onClick={handleRevertAllChanges}
            disabled={isSavingAllChanges}
          >
            Revert All Changes
          </button>
        </div>
      ) : null}

      {activeModal === 'create-flavor' ? (
        <div className={styles.createStepModalRoot} role="dialog" aria-modal="true" aria-labelledby="create-flavor-modal-title">
          <button
            type="button"
            aria-label="Close add flavor modal"
            className={styles.createStepModalBackdrop}
            onClick={() => setActiveModal(null)}
          />
          <div className={styles.createStepModalContainer}>
            <div className={styles.createStepModalPanel} ref={activeModalPanelRef}>
              <div className={styles.createStepModalHeader}>
                <h3 id="create-flavor-modal-title" className={styles.panelTitle}>Add Humor Flavor</h3>
                <button type="button" className={styles.secondaryButton} onClick={() => setActiveModal(null)} disabled={isCreatingFlavor}>
                  Close
                </button>
              </div>

              <form className={styles.form} onSubmit={handleCreateFlavor}>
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

                <div className={styles.formActions}>
                  <button type="button" className={styles.secondaryButton} onClick={() => setActiveModal(null)} disabled={isCreatingFlavor}>
                    Cancel
                  </button>
                  <button type="submit" className={styles.primaryButton} disabled={isCreatingFlavor}>
                    {isCreatingFlavor ? 'Creating...' : 'Create Flavor'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {activeModal === 'duplicate-flavor' ? (
        <div className={styles.createStepModalRoot} role="dialog" aria-modal="true" aria-labelledby="duplicate-flavor-modal-title">
          <button
            type="button"
            aria-label="Close duplicate flavor modal"
            className={styles.createStepModalBackdrop}
            onClick={() => setActiveModal(null)}
          />
          <div className={styles.createStepModalContainer}>
            <div className={styles.createStepModalPanel} ref={activeModalPanelRef}>
              <div className={styles.createStepModalHeader}>
                <h3 id="duplicate-flavor-modal-title" className={styles.panelTitle}>Duplicate Humor Flavor</h3>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setActiveModal(null)}
                  disabled={isDuplicatingFlavor}
                >
                  Close
                </button>
              </div>

              <p className={styles.sectionNote}>
                {selectedFlavor
                  ? `Duplicate ${selectedFlavor.slug} and all related steps with a new unique name.`
                  : 'Select a flavor first to duplicate it.'}
              </p>

              <form className={styles.form} onSubmit={handleDuplicateFlavor}>
                <label className={styles.fieldLabel} htmlFor="duplicate-flavor-description">New Flavor Name</label>
                <input
                  id="duplicate-flavor-description"
                  value={duplicateFlavorForm.description}
                  onChange={(event) =>
                    setDuplicateFlavorForm((previous) => ({
                      ...previous,
                      description: event.target.value,
                      slug: previous.slug ? previous.slug : slugify(event.target.value),
                    }))
                  }
                  className={styles.input}
                  placeholder="e.g. robot-speak-copy-2"
                  required
                />

                <label className={styles.fieldLabel} htmlFor="duplicate-flavor-slug">Slug</label>
                <input
                  id="duplicate-flavor-slug"
                  value={duplicateFlavorForm.slug}
                  onChange={(event) =>
                    setDuplicateFlavorForm((previous) => ({
                      ...previous,
                      slug: slugify(event.target.value),
                    }))
                  }
                  className={styles.input}
                  placeholder="unique-kebab-case-slug"
                  required
                />

                <div className={styles.formActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => setActiveModal(null)}
                    disabled={isDuplicatingFlavor}
                  >
                    Cancel
                  </button>
                  <button type="submit" className={styles.primaryButton} disabled={!selectedFlavorId || isDuplicatingFlavor}>
                    {isDuplicatingFlavor ? 'Duplicating...' : 'Duplicate Flavor'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {activeModal === 'select-test-image' ? (
        <div className={styles.createStepModalRoot} role="dialog" aria-modal="true" aria-labelledby="select-test-image-modal-title">
          <button
            type="button"
            aria-label="Close test image picker"
            className={styles.createStepModalBackdrop}
            onClick={() => setActiveModal(null)}
          />
          <div className={styles.createStepModalContainer}>
            <div className={styles.createStepModalPanel} ref={activeModalPanelRef}>
              <div className={styles.createStepModalHeader}>
                <h3 id="select-test-image-modal-title" className={styles.panelTitle}>Select Test-Set Image</h3>
                <button type="button" className={styles.secondaryButton} onClick={() => setActiveModal(null)}>
                  Close
                </button>
              </div>

              <div className={styles.testImageGrid}>
                {testImages.length > 0 ? (
                  testImages.map((image) => {
                    const imageId = String(image.id);
                    const isSelected = imageId === selectedImageId;
                    const imageDescription =
                      toDisplayText(image.image_description) ?? toDisplayText(image.additional_context) ?? '[no description]';

                    return (
                      <button
                        key={imageId}
                        type="button"
                        className={`${styles.testImageCard} ${isSelected ? styles.testImageCardSelected : ''}`}
                        onClick={() => {
                          setSelectedImageId(imageId);
                          setActiveModal(null);
                        }}
                      >
                        {image.url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={image.url} alt={`Test image ${image.id}`} className={styles.testImageThumbnail} />
                        ) : (
                          <div className={styles.testImageThumbnailFallback}>No preview</div>
                        )}
                        <span className={styles.testImageMeta}>id: {image.id}</span>
                        <span className={styles.testImageDescription}>{imageDescription.slice(0, 100)}</span>
                      </button>
                    );
                  })
                ) : (
                  <p className={styles.emptyText}>No test-set images available.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {activeModal === 'create-step' ? (
        <div className={styles.createStepModalRoot} role="dialog" aria-modal="true" aria-labelledby="create-step-modal-title">
          <button
            type="button"
            aria-label="Close create step modal"
            className={styles.createStepModalBackdrop}
            onClick={() => setActiveModal(null)}
          />
          <div className={styles.createStepModalContainer}>
            <div className={styles.createStepModalPanel} ref={activeModalPanelRef}>
              <div className={styles.createStepModalHeader}>
                <h3 id="create-step-modal-title" className={styles.panelTitle}>Create Step</h3>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setActiveModal(null)}
                  disabled={isCreatingStep}
                >
                  Close
                </button>
              </div>

              <p className={styles.sectionNote}>
                {selectedFlavor
                  ? `Creating a new step for flavor: ${selectedFlavor.slug} (id: ${selectedFlavor.id})`
                  : 'Select a flavor to create a new step.'}
              </p>

              <form className={styles.form} onSubmit={handleCreateStep}>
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

                <div className={styles.formActions}>
                  <button type="button" className={styles.secondaryButton} onClick={() => setActiveModal(null)} disabled={isCreatingStep}>
                    Cancel
                  </button>
                  <button type="submit" className={styles.primaryButton} disabled={!selectedFlavorId || isCreatingStep}>
                    {isCreatingStep ? 'Creating Step...' : 'Create Step'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {isBootLoading ? <p className={styles.loadingText}>Loading data...</p> : null}
    </section>
  );
}

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

const PIPELINE_BASE_URL = 'https://api.almostcrackd.ai';
const MAX_CAPTION_HISTORY_LIMIT = 200;
const DEFAULT_CAPTION_HISTORY_LIMIT = 40;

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

function parseInteger(value, fieldLabel) {
  const normalizedValue = toDisplayText(value);
  if (!normalizedValue) {
    return null;
  }

  const parsedValue = Number.parseInt(normalizedValue, 10);
  if (!Number.isFinite(parsedValue)) {
    throw new Error(`Invalid numeric value for ${fieldLabel}.`);
  }

  return parsedValue;
}

function parseFloatValue(value, fieldLabel) {
  const normalizedValue = toDisplayText(value);
  if (!normalizedValue) {
    return null;
  }

  const parsedValue = Number(normalizedValue);
  if (!Number.isFinite(parsedValue)) {
    throw new Error(`Invalid numeric value for ${fieldLabel}.`);
  }

  return parsedValue;
}

async function parseRequestJson(request) {
  try {
    return await request.json();
  } catch {
    throw new Error('Request body must be valid JSON.');
  }
}

async function getResponseErrorMessage(response, fallbackErrorMessage) {
  const rawBody = await response.text();
  if (!rawBody) {
    return `${fallbackErrorMessage} (HTTP ${response.status})`;
  }

  try {
    const parsedBody = JSON.parse(rawBody);
    if (typeof parsedBody?.message === 'string' && parsedBody.message.trim()) {
      return parsedBody.message;
    }

    if (typeof parsedBody?.error === 'string' && parsedBody.error.trim()) {
      return parsedBody.error;
    }
  } catch {
    return `${fallbackErrorMessage} (HTTP ${response.status})`;
  }

  return `${fallbackErrorMessage} (HTTP ${response.status})`;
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

async function getAuthorizedContext() {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      supabase: null,
      user: null,
      errorResponse: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('is_superadmin,is_matrix_admin')
    .eq('id', user.id)
    .maybeSingle();

  const hasAdminAccess = profile?.is_superadmin === true || profile?.is_matrix_admin === true;

  if (profileError || !hasAdminAccess) {
    return {
      supabase: null,
      user: null,
      errorResponse: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    };
  }

  return { supabase, user, errorResponse: null };
}

async function listFlavors(supabase) {
  const { data, error } = await supabase
    .from('humor_flavors')
    .select('id,created_datetime_utc,description,slug')
    .order('created_datetime_utc', { ascending: false })
    .limit(500);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ flavors: Array.isArray(data) ? data : [] });
}

async function listSteps(supabase, flavorId) {
  if (!flavorId) {
    return NextResponse.json({ error: 'flavorId is required.' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('humor_flavor_steps')
    .select(
      'id,created_datetime_utc,humor_flavor_id,llm_temperature,order_by,llm_input_type_id,llm_output_type_id,llm_model_id,humor_flavor_step_type_id,llm_system_prompt,llm_user_prompt,description'
    )
    .eq('humor_flavor_id', flavorId)
    .order('order_by', { ascending: true })
    .order('created_datetime_utc', { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ steps: Array.isArray(data) ? data : [] });
}

async function listCaptionHistory(supabase, flavorId, rawLimit) {
  if (!flavorId) {
    return NextResponse.json({ error: 'flavorId is required.' }, { status: 400 });
  }

  const parsedLimit = Number.parseInt(String(rawLimit ?? DEFAULT_CAPTION_HISTORY_LIMIT), 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), MAX_CAPTION_HISTORY_LIMIT)
    : DEFAULT_CAPTION_HISTORY_LIMIT;

  const { data, error } = await supabase
    .from('llm_model_responses')
    .select(
      'id,created_datetime_utc,llm_model_response,caption_request_id,llm_prompt_chain_id,humor_flavor_step_id,humor_flavor_id,llm_model_id'
    )
    .eq('humor_flavor_id', flavorId)
    .order('created_datetime_utc', { ascending: false })
    .limit(limit);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ responses: Array.isArray(data) ? data : [] });
}

async function listTestImages(supabase) {
  const { data, error } = await supabase
    .from('images')
    .select('id,created_datetime_utc,url,image_description,additional_context,is_common_use,is_public')
    .eq('is_common_use', true)
    .order('created_datetime_utc', { ascending: false })
    .limit(250);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ images: Array.isArray(data) ? data : [] });
}

async function ensureUniqueFlavorDescription(supabase, rawDescription) {
  const baseDescription = toDisplayText(rawDescription);
  if (!baseDescription) {
    throw new Error('description is required.');
  }

  let candidate = baseDescription;
  let suffix = 2;

  for (let attempt = 0; attempt < 250; attempt += 1) {
    const { data, error } = await supabase
      .from('humor_flavors')
      .select('id')
      .eq('description', candidate)
      .limit(1);

    if (error) {
      throw new Error(error.message);
    }

    if (!Array.isArray(data) || data.length === 0) {
      return candidate;
    }

    candidate = `${baseDescription} (${suffix})`;
    suffix += 1;
  }

  throw new Error('Could not generate a unique flavor name.');
}

async function ensureUniqueFlavorSlug(supabase, rawSlug) {
  const baseSlug = slugify(rawSlug);
  if (!baseSlug) {
    throw new Error('slug is required.');
  }

  let candidate = baseSlug;
  let suffix = 2;

  for (let attempt = 0; attempt < 250; attempt += 1) {
    const { data, error } = await supabase
      .from('humor_flavors')
      .select('id')
      .eq('slug', candidate)
      .limit(1);

    if (error) {
      throw new Error(error.message);
    }

    if (!Array.isArray(data) || data.length === 0) {
      return candidate;
    }

    candidate = `${baseSlug}-${suffix}`;
    suffix += 1;
  }

  throw new Error('Could not generate a unique flavor slug.');
}

async function createFlavor(supabase, payload, actorUserId) {
  const normalizedActorUserId = toDisplayText(actorUserId);
  if (!normalizedActorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const description = toDisplayText(payload?.description);
  const slug = toDisplayText(payload?.slug);

  if (!description || !slug) {
    return NextResponse.json({ error: 'description and slug are required.' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('humor_flavors')
    .insert({
      description,
      slug,
      created_by_user_id: normalizedActorUserId,
      modified_by_user_id: normalizedActorUserId,
    })
    .select('id,created_datetime_utc,description,slug')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ flavor: data });
}

async function duplicateFlavorWithSteps(supabase, payload, actorUserId) {
  const normalizedActorUserId = toDisplayText(actorUserId);
  if (!normalizedActorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const sourceFlavorId = toDisplayText(payload?.sourceFlavorId ?? payload?.flavorId ?? payload?.id);
  if (!sourceFlavorId) {
    return NextResponse.json({ error: 'sourceFlavorId is required.' }, { status: 400 });
  }

  const { data: sourceFlavor, error: sourceFlavorError } = await supabase
    .from('humor_flavors')
    .select('id,description,slug')
    .eq('id', sourceFlavorId)
    .maybeSingle();

  if (sourceFlavorError) {
    return NextResponse.json({ error: sourceFlavorError.message }, { status: 400 });
  }

  if (!sourceFlavor?.id) {
    return NextResponse.json({ error: 'The source flavor was not found.' }, { status: 404 });
  }

  const fallbackDescription =
    `${toDisplayText(sourceFlavor.description) ?? toDisplayText(sourceFlavor.slug) ?? 'humor flavor'} Copy`;
  const requestedDescription = toDisplayText(payload?.description) ?? fallbackDescription;
  const requestedSlug = toDisplayText(payload?.slug) ?? slugify(requestedDescription);

  let uniqueDescription;
  let uniqueSlug;

  try {
    uniqueDescription = await ensureUniqueFlavorDescription(supabase, requestedDescription);
    uniqueSlug = await ensureUniqueFlavorSlug(supabase, requestedSlug);
  } catch (error) {
    return NextResponse.json({ error: error?.message ?? 'Could not create a unique flavor name.' }, { status: 400 });
  }

  const { data: duplicatedFlavor, error: duplicateFlavorError } = await supabase
    .from('humor_flavors')
    .insert({
      description: uniqueDescription,
      slug: uniqueSlug,
      created_by_user_id: normalizedActorUserId,
      modified_by_user_id: normalizedActorUserId,
    })
    .select('id,created_datetime_utc,description,slug')
    .single();

  if (duplicateFlavorError) {
    return NextResponse.json({ error: duplicateFlavorError.message }, { status: 400 });
  }

  const { data: sourceSteps, error: sourceStepsError } = await supabase
    .from('humor_flavor_steps')
    .select(
      'llm_temperature,order_by,llm_input_type_id,llm_output_type_id,llm_model_id,humor_flavor_step_type_id,llm_system_prompt,llm_user_prompt,description'
    )
    .eq('humor_flavor_id', sourceFlavorId)
    .order('order_by', { ascending: true });

  if (sourceStepsError) {
    return NextResponse.json({ error: sourceStepsError.message }, { status: 400 });
  }

  const stepsToInsert = (sourceSteps ?? []).map((step) => ({
    humor_flavor_id: duplicatedFlavor.id,
    llm_temperature: step.llm_temperature,
    order_by: step.order_by,
    llm_input_type_id: step.llm_input_type_id,
    llm_output_type_id: step.llm_output_type_id,
    llm_model_id: step.llm_model_id,
    humor_flavor_step_type_id: step.humor_flavor_step_type_id,
    llm_system_prompt: step.llm_system_prompt,
    llm_user_prompt: step.llm_user_prompt,
    description: step.description,
    created_by_user_id: normalizedActorUserId,
    modified_by_user_id: normalizedActorUserId,
  }));

  if (stepsToInsert.length > 0) {
    const { error: duplicatedStepsError } = await supabase
      .from('humor_flavor_steps')
      .insert(stepsToInsert);

    if (duplicatedStepsError) {
      return NextResponse.json({ error: duplicatedStepsError.message }, { status: 400 });
    }
  }

  return NextResponse.json({
    flavor: duplicatedFlavor,
    copiedStepCount: stepsToInsert.length,
  });
}

async function updateFlavor(supabase, payload, actorUserId) {
  const normalizedActorUserId = toDisplayText(actorUserId);
  if (!normalizedActorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const id = toDisplayText(payload?.id);
  if (!id) {
    return NextResponse.json({ error: 'Flavor id is required.' }, { status: 400 });
  }

  const values = {};
  const description = toDisplayText(payload?.description);
  const slug = toDisplayText(payload?.slug);

  if (description) {
    values.description = description;
  }

  if (slug) {
    values.slug = slug;
  }

  if (Object.keys(values).length === 0) {
    return NextResponse.json({ error: 'At least one field is required.' }, { status: 400 });
  }

  values.modified_by_user_id = normalizedActorUserId;

  const { data, error } = await supabase
    .from('humor_flavors')
    .update(values)
    .eq('id', id)
    .select('id,created_datetime_utc,description,slug')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ flavor: data });
}

async function deleteFlavor(supabase, flavorId) {
  if (!flavorId) {
    return NextResponse.json({ error: 'Flavor id is required.' }, { status: 400 });
  }

  const { error: stepDeleteError } = await supabase
    .from('humor_flavor_steps')
    .delete()
    .eq('humor_flavor_id', flavorId);

  if (stepDeleteError) {
    return NextResponse.json({ error: stepDeleteError.message }, { status: 400 });
  }

  const { error: flavorDeleteError } = await supabase
    .from('humor_flavors')
    .delete()
    .eq('id', flavorId);

  if (flavorDeleteError) {
    return NextResponse.json({ error: flavorDeleteError.message }, { status: 400 });
  }

  return NextResponse.json({ id: flavorId });
}

async function buildStepValues(payload, supabase) {
  const flavorId = toDisplayText(payload?.humor_flavor_id ?? payload?.flavorId);
  if (!flavorId) {
    throw new Error('humor_flavor_id is required.');
  }

  let nextOrderBy = parseInteger(payload?.order_by, 'order_by');

  if (nextOrderBy === null) {
    const { data: highestOrderRows, error: highestOrderError } = await supabase
      .from('humor_flavor_steps')
      .select('order_by')
      .eq('humor_flavor_id', flavorId)
      .order('order_by', { ascending: false })
      .limit(1);

    if (highestOrderError) {
      throw new Error(highestOrderError.message);
    }

    const highestOrderValue = Array.isArray(highestOrderRows) && highestOrderRows.length > 0
      ? parseInteger(highestOrderRows[0]?.order_by, 'order_by')
      : null;

    nextOrderBy = highestOrderValue !== null ? highestOrderValue + 1 : 1;
  }

  const llmInputTypeId = parseInteger(payload?.llm_input_type_id, 'llm_input_type_id');
  const llmOutputTypeId = parseInteger(payload?.llm_output_type_id, 'llm_output_type_id');
  const llmModelId = parseInteger(payload?.llm_model_id, 'llm_model_id');
  const humorFlavorStepTypeId = parseInteger(payload?.humor_flavor_step_type_id, 'humor_flavor_step_type_id');

  if (llmInputTypeId === null || llmOutputTypeId === null || llmModelId === null || humorFlavorStepTypeId === null) {
    throw new Error('llm_input_type_id, llm_output_type_id, llm_model_id, and humor_flavor_step_type_id are required.');
  }

  const llmSystemPrompt = toDisplayText(payload?.llm_system_prompt);
  const llmUserPrompt = toDisplayText(payload?.llm_user_prompt);

  if (!llmSystemPrompt || !llmUserPrompt) {
    throw new Error('llm_system_prompt and llm_user_prompt are required.');
  }

  const values = {
    humor_flavor_id: flavorId,
    llm_temperature: parseFloatValue(payload?.llm_temperature, 'llm_temperature'),
    order_by: nextOrderBy,
    llm_input_type_id: llmInputTypeId,
    llm_output_type_id: llmOutputTypeId,
    llm_model_id: llmModelId,
    humor_flavor_step_type_id: humorFlavorStepTypeId,
    llm_system_prompt: llmSystemPrompt,
    llm_user_prompt: llmUserPrompt,
    description: toDisplayText(payload?.description),
  };

  return values;
}

async function createStep(supabase, payload, actorUserId) {
  const normalizedActorUserId = toDisplayText(actorUserId);
  if (!normalizedActorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let values;

  try {
    values = await buildStepValues(payload, supabase);
  } catch (error) {
    return NextResponse.json({ error: error?.message ?? 'Invalid step values.' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('humor_flavor_steps')
    .insert({
      ...values,
      created_by_user_id: normalizedActorUserId,
      modified_by_user_id: normalizedActorUserId,
    })
    .select(
      'id,created_datetime_utc,humor_flavor_id,llm_temperature,order_by,llm_input_type_id,llm_output_type_id,llm_model_id,humor_flavor_step_type_id,llm_system_prompt,llm_user_prompt,description'
    )
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ step: data });
}

async function updateStep(supabase, payload, actorUserId) {
  const normalizedActorUserId = toDisplayText(actorUserId);
  if (!normalizedActorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const id = toDisplayText(payload?.id);
  if (!id) {
    return NextResponse.json({ error: 'Step id is required.' }, { status: 400 });
  }

  const values = {};

  if (Object.hasOwn(payload ?? {}, 'humor_flavor_id')) {
    const flavorId = toDisplayText(payload?.humor_flavor_id);
    if (!flavorId) {
      return NextResponse.json({ error: 'humor_flavor_id cannot be empty.' }, { status: 400 });
    }
    values.humor_flavor_id = flavorId;
  }

  if (Object.hasOwn(payload ?? {}, 'llm_temperature')) {
    try {
      values.llm_temperature = parseFloatValue(payload?.llm_temperature, 'llm_temperature');
    } catch (error) {
      return NextResponse.json({ error: error?.message ?? 'Invalid llm_temperature.' }, { status: 400 });
    }
  }

  const integerFields = [
    'order_by',
    'llm_input_type_id',
    'llm_output_type_id',
    'llm_model_id',
    'humor_flavor_step_type_id',
  ];

  for (const field of integerFields) {
    if (!Object.hasOwn(payload ?? {}, field)) {
      continue;
    }

    try {
      const parsedValue = parseInteger(payload?.[field], field);
      if (parsedValue === null) {
        return NextResponse.json({ error: `${field} cannot be empty.` }, { status: 400 });
      }
      values[field] = parsedValue;
    } catch (error) {
      return NextResponse.json({ error: error?.message ?? `Invalid ${field}.` }, { status: 400 });
    }
  }

  if (Object.hasOwn(payload ?? {}, 'llm_system_prompt')) {
    const nextSystemPrompt = toDisplayText(payload?.llm_system_prompt);
    if (!nextSystemPrompt) {
      return NextResponse.json({ error: 'llm_system_prompt cannot be empty.' }, { status: 400 });
    }
    values.llm_system_prompt = nextSystemPrompt;
  }

  if (Object.hasOwn(payload ?? {}, 'llm_user_prompt')) {
    const nextUserPrompt = toDisplayText(payload?.llm_user_prompt);
    if (!nextUserPrompt) {
      return NextResponse.json({ error: 'llm_user_prompt cannot be empty.' }, { status: 400 });
    }
    values.llm_user_prompt = nextUserPrompt;
  }

  if (Object.hasOwn(payload ?? {}, 'description')) {
    values.description = toDisplayText(payload?.description);
  }

  if (Object.keys(values).length === 0) {
    return NextResponse.json({ error: 'At least one field is required.' }, { status: 400 });
  }

  values.modified_by_user_id = normalizedActorUserId;

  const { data, error } = await supabase
    .from('humor_flavor_steps')
    .update(values)
    .eq('id', id)
    .select(
      'id,created_datetime_utc,humor_flavor_id,llm_temperature,order_by,llm_input_type_id,llm_output_type_id,llm_model_id,humor_flavor_step_type_id,llm_system_prompt,llm_user_prompt,description'
    )
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ step: data });
}

async function deleteStep(supabase, stepId) {
  if (!stepId) {
    return NextResponse.json({ error: 'Step id is required.' }, { status: 400 });
  }

  const { error } = await supabase
    .from('humor_flavor_steps')
    .delete()
    .eq('id', stepId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ id: stepId });
}

async function reorderSteps(supabase, payload, actorUserId) {
  const normalizedActorUserId = toDisplayText(actorUserId);
  if (!normalizedActorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const flavorId = toDisplayText(payload?.flavorId);
  if (!flavorId) {
    return NextResponse.json({ error: 'flavorId is required.' }, { status: 400 });
  }

  const orderedStepIds = Array.isArray(payload?.orderedStepIds)
    ? payload.orderedStepIds.map((value) => toDisplayText(value)).filter(Boolean)
    : [];

  if (orderedStepIds.length === 0) {
    return NextResponse.json({ error: 'orderedStepIds is required.' }, { status: 400 });
  }

  const { data: existingSteps, error: existingStepsError } = await supabase
    .from('humor_flavor_steps')
    .select('id')
    .eq('humor_flavor_id', flavorId);

  if (existingStepsError) {
    return NextResponse.json({ error: existingStepsError.message }, { status: 400 });
  }

  const existingStepIds = new Set((existingSteps ?? []).map((row) => toDisplayText(row?.id)).filter(Boolean));
  if (existingStepIds.size !== orderedStepIds.length) {
    return NextResponse.json({ error: 'orderedStepIds must include every step in the selected flavor exactly once.' }, { status: 400 });
  }

  for (const stepId of orderedStepIds) {
    if (!existingStepIds.has(stepId)) {
      return NextResponse.json({ error: 'orderedStepIds contains an unknown step id.' }, { status: 400 });
    }
  }

  for (let index = 0; index < orderedStepIds.length; index += 1) {
    const stepId = orderedStepIds[index];
    const { error } = await supabase
      .from('humor_flavor_steps')
      .update({ order_by: index + 1, modified_by_user_id: normalizedActorUserId })
      .eq('id', stepId)
      .eq('humor_flavor_id', flavorId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
  }

  const { data: updatedSteps, error: updatedStepsError } = await supabase
    .from('humor_flavor_steps')
    .select(
      'id,created_datetime_utc,humor_flavor_id,llm_temperature,order_by,llm_input_type_id,llm_output_type_id,llm_model_id,humor_flavor_step_type_id,llm_system_prompt,llm_user_prompt,description'
    )
    .eq('humor_flavor_id', flavorId)
    .order('order_by', { ascending: true })
    .order('created_datetime_utc', { ascending: true });

  if (updatedStepsError) {
    return NextResponse.json({ error: updatedStepsError.message }, { status: 400 });
  }

  return NextResponse.json({ steps: Array.isArray(updatedSteps) ? updatedSteps : [] });
}

async function generateTestCaptions(supabase, payload) {
  const flavorId = toDisplayText(payload?.flavorId);
  const imageId = toDisplayText(payload?.imageId);

  if (!flavorId || !imageId) {
    return NextResponse.json({ error: 'flavorId and imageId are required.' }, { status: 400 });
  }

  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (sessionError) {
    return NextResponse.json({ error: `Could not read the current session: ${sessionError.message}` }, { status: 401 });
  }

  const accessToken = toDisplayText(session?.access_token);
  if (!accessToken) {
    return NextResponse.json({ error: 'No active access token found. Please sign in again.' }, { status: 401 });
  }

  const { data: flavor, error: flavorError } = await supabase
    .from('humor_flavors')
    .select('id,slug')
    .eq('id', flavorId)
    .maybeSingle();

  if (flavorError) {
    return NextResponse.json({ error: flavorError.message }, { status: 400 });
  }

  const flavorSlug = toDisplayText(flavor?.slug);

  const requestBody = {
    imageId,
    humorFlavorId: flavorId,
    humor_flavor_id: flavorId,
    flavorId,
    humorFlavorSlug: flavorSlug,
    humor_flavor_slug: flavorSlug,
  };

  const response = await fetch(`${PIPELINE_BASE_URL}/pipeline/generate-captions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
    cache: 'no-store',
  });

  if (!response.ok) {
    return NextResponse.json(
      { error: await getResponseErrorMessage(response, 'Could not generate captions for the selected flavor.') },
      { status: 400 }
    );
  }

  let rawPayload;
  try {
    rawPayload = await response.json();
  } catch {
    rawPayload = null;
  }

  return NextResponse.json({
    captions: normalizeGeneratedCaptions(rawPayload),
    raw: rawPayload,
  });
}

export async function GET(request) {
  const { supabase, errorResponse } = await getAuthorizedContext();
  if (errorResponse) {
    return errorResponse;
  }

  const { searchParams } = new URL(request.url);
  const resource = toDisplayText(searchParams.get('resource'));

  if (!resource) {
    return NextResponse.json({ error: 'resource is required.' }, { status: 400 });
  }

  if (resource === 'flavors') {
    return listFlavors(supabase);
  }

  if (resource === 'steps') {
    return listSteps(supabase, toDisplayText(searchParams.get('flavorId')));
  }

  if (resource === 'captions') {
    return listCaptionHistory(supabase, toDisplayText(searchParams.get('flavorId')), searchParams.get('limit'));
  }

  if (resource === 'test-images') {
    return listTestImages(supabase);
  }

  return NextResponse.json({ error: 'Unsupported resource.' }, { status: 400 });
}

export async function POST(request) {
  const { supabase, user, errorResponse } = await getAuthorizedContext();
  if (errorResponse) {
    return errorResponse;
  }

  let payload;
  try {
    payload = await parseRequestJson(request);
  } catch (error) {
    return NextResponse.json({ error: error?.message ?? 'Request body must be valid JSON.' }, { status: 400 });
  }

  const resource = toDisplayText(payload?.resource);
  if (!resource) {
    return NextResponse.json({ error: 'resource is required.' }, { status: 400 });
  }

  if (resource === 'flavors') {
    return createFlavor(supabase, payload, user?.id);
  }

  if (resource === 'steps') {
    return createStep(supabase, payload, user?.id);
  }

  if (resource === 'duplicate-flavor') {
    return duplicateFlavorWithSteps(supabase, payload, user?.id);
  }

  if (resource === 'reorder-steps') {
    return reorderSteps(supabase, payload, user?.id);
  }

  if (resource === 'test-captions') {
    return generateTestCaptions(supabase, payload);
  }

  return NextResponse.json({ error: 'Unsupported resource.' }, { status: 400 });
}

export async function PATCH(request) {
  const { supabase, user, errorResponse } = await getAuthorizedContext();
  if (errorResponse) {
    return errorResponse;
  }

  let payload;
  try {
    payload = await parseRequestJson(request);
  } catch (error) {
    return NextResponse.json({ error: error?.message ?? 'Request body must be valid JSON.' }, { status: 400 });
  }

  const resource = toDisplayText(payload?.resource);
  if (!resource) {
    return NextResponse.json({ error: 'resource is required.' }, { status: 400 });
  }

  if (resource === 'flavors') {
    return updateFlavor(supabase, payload, user?.id);
  }

  if (resource === 'steps') {
    return updateStep(supabase, payload, user?.id);
  }

  return NextResponse.json({ error: 'Unsupported resource.' }, { status: 400 });
}

export async function DELETE(request) {
  const { supabase, errorResponse } = await getAuthorizedContext();
  if (errorResponse) {
    return errorResponse;
  }

  const { searchParams } = new URL(request.url);
  const resource = toDisplayText(searchParams.get('resource'));
  const id = toDisplayText(searchParams.get('id'));

  if (!resource) {
    return NextResponse.json({ error: 'resource is required.' }, { status: 400 });
  }

  if (resource === 'flavors') {
    return deleteFlavor(supabase, id);
  }

  if (resource === 'steps') {
    return deleteStep(supabase, id);
  }

  return NextResponse.json({ error: 'Unsupported resource.' }, { status: 400 });
}

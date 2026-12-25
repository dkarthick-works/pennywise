import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { convertEvent, createEvent, deleteEvent, duplicateEvent, EventsApiError, getEvent, listEvents, updateEvent } from "../api/events";
import type { EventListParams, EventUpdateInput, PlannedEventDetail } from "../api/events";
import { eventKeys } from "../lib/eventQueryKeys";
import { invalidateAllTransactionCaches, invalidateEventCaches, invalidateTransactionNameSuggestions } from "../lib/monthCaches";

export const retryEventRead = (count: number, error: unknown) => !(error instanceof EventsApiError && error.status === 404) && count < 2;
export function useEvent(id: string) {
  return useQuery({ queryKey: eventKeys.detail(id), queryFn: ({ signal }) => getEvent(id, signal), enabled: !!id, retry: retryEventRead });
}
export function useEventList(params: EventListParams) {
  return useQuery({ queryKey: eventKeys.list(params), queryFn: ({ signal }) => listEvents(params, signal), retry: retryEventRead });
}
export function useEventMutations() {
  const qc = useQueryClient();
  async function invalidate() {
    await Promise.all([qc.invalidateQueries({ queryKey: eventKeys.lists }), qc.invalidateQueries({ queryKey: eventKeys.suggestions })]);
  }
  async function saved(event: PlannedEventDetail) {
    await qc.cancelQueries({ queryKey: eventKeys.detail(event.id) });
    qc.setQueryData(eventKeys.detail(event.id), event);
    await invalidate();
  }
  // Lines can move between months, so refresh all of them.
  function refreshTransactions() {
    invalidateAllTransactionCaches(qc);
    invalidateTransactionNameSuggestions(qc, "daily");
  }
  const create = useMutation({ mutationFn: createEvent, retry: false, onSuccess: saved });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: EventUpdateInput }) => updateEvent(id, body),
    retry: false,
    onSuccess: async (event) => {
      await saved(event);
      if (event.converted_at) refreshTransactions(); // the save also updated its transactions
    },
  });
  const duplicate = useMutation({ mutationFn: ({ id, name, target_date }: { id: string; name?: string; target_date?: string }) => duplicateEvent(id, { ...(name ? { name } : {}), ...(target_date ? { target_date } : {}) }), retry: false, onSuccess: saved });
  const convert = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { version: number } }) => convertEvent(id, body),
    retry: false,
    onSuccess: async (event) => {
      await saved(event);
      refreshTransactions();
    },
  });
  const remove = useMutation({ mutationFn: ({ id, version, deleteTransaction }: { id: string; version: number; deleteTransaction?: boolean }) => deleteTransaction === undefined ? deleteEvent(id, version) : deleteEvent(id, version, deleteTransaction), retry: false, onSuccess: async (_, { id, deleteTransaction }) => {
    await qc.cancelQueries({ queryKey: eventKeys.detail(id) });
    qc.removeQueries({ queryKey: eventKeys.detail(id) });
    invalidateEventCaches(qc);
    if (deleteTransaction !== undefined) refreshTransactions(); // deleted, or kept and now editable
  } });
  return { create, update, duplicate, convert, remove };
}

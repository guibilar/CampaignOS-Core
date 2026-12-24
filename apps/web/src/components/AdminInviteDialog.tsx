import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { useMutation } from "urql";
import {
  Button,
  Form,
  FormActions,
  FormError,
  FormField,
  Input,
  Modal,
} from "@campaignos/ui";

import { CreateAdminInviteDocument } from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";

export interface AdminInviteDialogProps {
  open: boolean;
  onClose: () => void;
  onInvited: () => void;
}

export function AdminInviteDialog({
  open,
  onClose,
  onInvited,
}: AdminInviteDialogProps) {
  const titleId = useId();
  const [{ error, fetching }, createInvite] = useMutation(
    CreateAdminInviteDocument,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const openRef = useRef(open);

  // urql's mutation state has no reset, so the previous attempt's error would
  // greet the next opening; it's only shown once this opening has submitted.
  const [submitted, setSubmitted] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSubmitted(false);
    }
  }

  useEffect(() => {
    openRef.current = open;
    if (open) {
      formRef.current?.reset();
    }
  }, [open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim();

    setSubmitted(true);
    const result = await createInvite({ input: { email } });

    if (!openRef.current) {
      return;
    }

    if (result.data?.createAdminInvite) {
      form.reset();
      onInvited();
    }
  }

  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId}>
      <h2 id={titleId}>Invite user</h2>
      <Form ref={formRef} onSubmit={handleSubmit}>
        <FormError>{submitted ? formatGraphQLError(error) : null}</FormError>
        <FormField label="Email" htmlFor="admin-invite-email">
          <Input id="admin-invite-email" name="email" type="email" required />
        </FormField>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={fetching}>
            Send invite
          </Button>
        </FormActions>
      </Form>
    </Modal>
  );
}

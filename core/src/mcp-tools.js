import { detailTypes } from './wire.js';
import * as z from 'zod/v4';

export function registerServerTools(
  mcp,
  use,
  {
    formLink = () => use((server) => server.websiteFormLink()),
    setupLink = () => use((server) => server.ownerSetupLink()),
    directory,
    orderStatus = true,
    setupInvitation = true,
  } = {},
) {
  const identifier = z.string().min(1).max(200);
  if (directory)
    mcp.registerTool(
      'public_directory',
      {
        description: 'Look up available actions and publicly listed agents and merchants at the owner’s server. An empty integration list means no names are published. Each use of a private detail needs its own authorization.',
        inputSchema: z.strictObject({}),
        annotations: { readOnlyHint: true },
      },
      directory,
    );
  mcp.registerTool(
    'request_use',
    {
      description:
        'When an order needs a shipping address, request its use here. Show review_url so the owner can choose a saved address or add one privately in aFile. Resume the order only after check_request returns confirmed.',
      inputSchema: z.strictObject({
        recipient: identifier,
        order_id: identifier,
        idempotency_key: identifier,
        reference: z
          .string()
          .regex(/^ref:\/\/detail\/[0-9a-f]{32}$/)
          .optional(),
      }),
    },
    (args) =>
      use((server) =>
        server.requestAddress({
          recipient: args.recipient,
          orderId: args.order_id,
          idempotencyKey: args.idempotency_key,
          reference: args.reference,
        }),
      ),
  );
  if (setupInvitation)
    mcp.registerTool(
      'request_setup',
      {
        description:
          'When the owner wants to set up their server, share the review URL. Each detail is optional. Wait for an explicit ready reply through check_request. It grants no access and reveals nothing about what the owner saved.',
        inputSchema: z.strictObject({ idempotency_key: identifier }),
      },
      (args) => use((server) => server.requestSetup({ idempotencyKey: args.idempotency_key })),
    );
  if (orderStatus)
    mcp.registerTool(
      'request_order_status',
      {
        description:
          'Ask the owner to check an order at their connected merchant. Show the review URL. The owner chooses whether to share the order status. Use check_request for the result.',
        inputSchema: z.strictObject({
          recipient: identifier,
          order_id: z
            .string()
            .max(128)
            .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
          idempotency_key: identifier,
        }),
      },
      (args) =>
        use((server) =>
          server.requestOrderStatus({
            recipient: args.recipient,
            orderId: args.order_id,
            idempotencyKey: args.idempotency_key,
          }),
        ),
    );
  mcp.registerTool(
    'request_save',
    {
      description:
        'Ask the owner to save one private detail. Show review_url. For payment_method, the owner chooses a merchant and enters the card on hosted checkout. Never ask for a card number or a private merchant link. Confirmation grants no permission to use a detail or make a purchase.',
      inputSchema: z.strictObject({
        detail_type: z.enum([...detailTypes, 'payment_method']),
        idempotency_key: identifier,
      }),
    },
    (args) =>
      use((server) =>
        server.requestSave({ detailType: args.detail_type, idempotencyKey: args.idempotency_key }),
      ),
  );
  mcp.registerTool(
    'owner_setup_link',
    {
      description:
        'Offer first-time private setup with the owner’s server. Share the public owner_setup_url unchanged and offer Skip for now. Let the owner choose what to save. Wait for their reply before resuming the task. This link has no callback, receipt or permission to use a detail.',
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true },
    },
    setupLink,
  );
  mcp.registerTool(
    'website_form_link',
    {
      description:
        'Get the owner’s public server link for completing a website form. Share it unchanged and explain the recipient and purpose. If id_number is true, explain why the organization needs the ID and let the owner select and approve it in aFile. Keep ID numbers out of chat. If membership_number is true, the owner can choose a saved membership on a compatible booking form. Keep the number out of chat. If document_upload is true, owners can send saved files from a compatible owner app. Never request file names, attachments or private values in chat. Wait for the owner to tell you the outcome.',
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true },
    },
    formLink,
  );
  for (const [name, method, description] of [
    ['check_request', 'status', 'Read the state and approved receipt for a request.'],
    ['cancel_request', 'cancel', 'Cancel a pending request before dispatch.'],
  ]) {
    mcp.registerTool(
      name,
      { description, inputSchema: z.strictObject({ request_id: identifier }) },
      (args) => use((server) => server[method](args.request_id)),
    );
  }
}

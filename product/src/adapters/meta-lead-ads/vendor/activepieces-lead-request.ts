/*
 * Copyright (c) 2020-2024 Activepieces Inc.
 * Portions adapted from Activepieces Community under the MIT Expat license.
 * See LICENSE.activepieces.txt for the complete notice.
 */

type ReadRequest = {
  readonly method: 'GET';
  readonly path: string;
  readonly query: { readonly fields: string };
  readonly headers: { readonly authorization: string };
};

// The Community piece fetches the lead ID with these fields. Keep the
// metadata subset and send the token in the header for the fixture ingress.
const LEAD_FIELDS = 'id,created_time,form_id';

export function getLead({ leadId, accessToken }: {
  readonly leadId: string;
  readonly accessToken: string;
}): ReadRequest {
  return {
    method: 'GET',
    path: `/${leadId}`,
    query: { fields: LEAD_FIELDS },
    headers: { authorization: `Bearer ${accessToken}` },
  };
}

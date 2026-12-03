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

// Keep the metadata subset by default. The opted-in synthetic probe reduces
// field_data to availability before passing it beyond the connector.
const LEAD_FIELDS = 'id,created_time,form_id';

export function getLead({ leadId, accessToken, syntheticContactFields }: {
  readonly leadId: string;
  readonly accessToken: string;
  readonly syntheticContactFields?: true;
}): ReadRequest {
  return {
    method: 'GET',
    path: `/${leadId}`,
    query: { fields: syntheticContactFields ? LEAD_FIELDS + ',field_data' : LEAD_FIELDS },
    headers: { authorization: `Bearer ${accessToken}` },
  };
}

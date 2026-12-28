import React from "react";
import { useMeta } from "../api/queries";
import { useT } from "../i18n";
import { openLink } from "../lib/links";
import { Mail, Phone } from "../ui/icons";
import { MenuCard, MenuRow } from "./MenuRow";

/** Gigssy's email and phone, from the server's settings. Not set up yet = nothing is shown. */
export function SupportContact() {
  const { t } = useT();
  const support = useMeta().data?.support;
  if (!support?.email && !support?.phone) return null;
  return (
    <MenuCard>
      {support.email ? (
        <MenuRow
          Icon={Mail}
          tint="blue"
          title={t("help.email")}
          sub={support.email}
          onPress={() => openLink(`mailto:${support.email}`)}
        />
      ) : null}
      {support.phone ? (
        <MenuRow
          Icon={Phone}
          tint="teal"
          title={t("help.call")}
          sub={support.phone}
          onPress={() => openLink(`tel:${support.phone}`)}
        />
      ) : null}
    </MenuCard>
  );
}

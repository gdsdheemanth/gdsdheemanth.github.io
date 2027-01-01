Object.assign(FIGS, {
netsecdef_fwflow:{ t:"A stateful firewall decides per packet", cap:"A new SYN is checked against the rule list; the reply packets of an allowed connection match the connection-tracking table and skip the rules. Anything that matches nothing meets the default policy.", svg:S("netsecdef1", 250, "Packet flow through a stateful firewall",
  B(20, 90, 120, 60, "fill", ["Packet in", "SYN to :8080"]) +
  A("netsecdef1", "M140 120 L190 120") +
  B(190, 90, 150, 60, "sp", ["Conntrack lookup", "known connection?"]) +
  A("netsecdef1", "M340 105 L420 55", "acc") + T(365, 72, "yes", "sm", "middle") +
  B(420, 30, 150, 50, "okf", ["ACCEPT", "established, related"]) +
  A("netsecdef1", "M340 135 L420 185", "dash") + T(365, 178, "no (new)", "sm", "middle") +
  B(420, 160, 150, 50, "st", ["Rule list, top down", "first match wins"]) +
  A("netsecdef1", "M570 185 L620 185") +
  B(620, 120, 120, 44, "okf", ["ACCEPT", "rule matched"]) +
  B(620, 175, 120, 44, "ka", ["Default policy", "DROP or REJECT"]) +
  T(380, 240, "A stateless filter has no lookup box: every packet meets the rule list", "sm", "middle")) },
netsecdef_zones:{ t:"Zones and the firewalls between them", cap:"Traffic may only flow along the arrows. The database zone has no route from the internet, and a compromised web server can reach one port, not the whole network.", svg:S("netsecdef2", 290, "Network zones: internet, DMZ, application, database, management",
  B(20, 110, 110, 60, "fill", ["Internet", "untrusted"]) +
  A("netsecdef2", "M130 140 L185 140") + T(158, 128, "443", "sm", "middle") +
  B(185, 95, 120, 90, "ka", ["DMZ", "reverse proxy", "WAF"]) +
  A("netsecdef2", "M305 140 L370 140") + T(338, 128, "8080", "sm", "middle") +
  B(370, 95, 120, 90, "sp", ["App zone", "web and API", "servers"]) +
  A("netsecdef2", "M490 140 L555 140") + T(522, 128, "5432", "sm", "middle") +
  B(555, 95, 120, 90, "st", ["Data zone", "databases", "no internet"]) +
  B(255, 220, 240, 50, "pr", ["Management zone", "bastion, SSH, logging"]) +
  A("netsecdef2", "M375 220 L375 190", "dash") +
  T(690, 140, "FW", "b", "start") + T(20, 270, "Each arrow is an explicit allow rule; everything else is dropped and logged", "sm", "start")) },
netsecdef_sensors:{ t:"Where defensive sensors sit", cap:"Each sensor sees a different slice: the WAF sees decrypted HTTP, the IDS sees packets on a mirror port, and flow records from the router show who talked to whom without content.", svg:S("netsecdef3", 270, "Placement of WAF, IDS and flow collector",
  B(20, 100, 100, 55, "fill", ["Internet"]) +
  A("netsecdef3", "M120 128 L170 128") +
  B(170, 100, 110, 55, "ka", ["Edge router", "flow export"]) +
  A("netsecdef3", "M280 128 L330 128") +
  B(330, 100, 100, 55, "st", ["Firewall"]) +
  A("netsecdef3", "M430 128 L480 128") +
  B(480, 100, 110, 55, "sp", ["WAF / proxy", "decrypted HTTP"]) +
  A("netsecdef3", "M590 128 L640 128") +
  B(640, 100, 100, 55, "fill", ["Servers"]) +
  B(170, 200, 110, 50, "pr", ["Flow collector", "who talked"]) + A("netsecdef3", "M225 155 L225 200", "dash") +
  B(330, 200, 140, 50, "pr", ["IDS / Zeek", "mirror port (SPAN)"]) + A("netsecdef3", "M380 155 L380 200", "dash") +
  B(520, 200, 140, 50, "pr", ["SIEM", "alerts and logs"]) + A("netsecdef3", "M470 225 L520 225") +
  T(380, 40, "Dashed lines are copies of traffic or records, not the live path", "sm", "middle")) },
});

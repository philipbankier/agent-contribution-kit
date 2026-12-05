"""Editable host settings accepted by the mapforge writer and installer."""

# Match R24PlayableMatchRules.Limits and the controls on the host board.
RANGES = {
    "max_players": (2, 24), "teams": (2, 8), "time_limit": (0, 3600),
    "score_limit": (0, 500), "rounds": (1, 10), "start_backpacks": (0, 3),
    "damage": (0., 6.), "build_damage": (0., 3.), "headshots": (0., 3.),
    "walk": (.25, 5.), "fling": (0., 3.), "respawn_delay": (1., 30.),
    "protection": (0., 10.), "downed_seconds": (10., 180.), "zone_damage": (0., 50.),
    "zone_speed": (.1, 20.), "zone_wait": (0., 300.), "health_regen": (0., 20.),
    "shield_regen": (0., 20.), "starting_health": (1, 100), "starting_shield": (0, 100),
}
SWITCHES = set("friendly_fire enemy_revive dual_wield fists parry loot catalog tanks helicopters vehicles "
               "jetpack grapple_gun grapple_pull grapple_pull_friends flashbangs smoke_grenades zone_enabled "
               "builds infinite_builds infinite_ammo".split())
WEAPONS = set("cx4 dt11 px4 mk18 awp ump magnum m60 m1014 p90 uzis matadors spr katana excalibur cyberblade "
              "mp5 mp9 1911 tec9 akm rfb fal s85 smaw knife grapple mg338 wand".split())
START_ITEMS = WEAPONS | set("frag zone flash smoke banana soda shaker shield".split())
ITEMS = START_ITEMS | {"backpack", "jetpack"}


def validate_preset(block):
    if not isinstance(block, dict) or set(block) != {"name", "overrides"}:
        raise ValueError("hostPreset needs name and overrides")
    name, rules = block["name"], block["overrides"]
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 24 or not name.isprintable() or any(c in name for c in "<>"):
        raise ValueError("hostPreset name must be 1 to 24 printable characters without markup")
    if not isinstance(rules, dict) or not rules:
        raise ValueError("hostPreset needs one or more host rule overrides")
    for key, value in rules.items():
        if key in RANGES:
            low, high = RANGES[key]
            valid = type(value) in (int, float) and (type(low) is float or type(value) is int)
            valid = valid and (low <= value <= high or key == "teams" and value == 0 and rules.get("mode") == "respawn")
        elif key in SWITCHES:
            valid = type(value) is bool
        elif key == "mode":
            valid = value in ("revive", "respawn")
        elif key == "loadout":
            valid = value in ("ump", "standard", "pistols", "swords", "custom")
        elif key == "items_off":
            valid = isinstance(value, list) and all(isinstance(v, str) and v in ITEMS for v in value)
        elif key == "start_items":
            items = value.split("+") if isinstance(value, str) else []
            slots = rules.get("start_backpacks", 3)
            valid = type(slots) is int and 1 <= len(items) <= 3 + slots and len(set(items)) == len(items) and all(v in START_ITEMS for v in items)
        else:
            raise ValueError("unknown or unavailable hostPreset rule: " + key)
        if not valid:
            raise ValueError("invalid hostPreset value for %s: %r" % (key, value))
    if rules.get("mode") == "respawn" and rules.get("zone_enabled"):
        raise ValueError("zone_enabled requires revive mode")

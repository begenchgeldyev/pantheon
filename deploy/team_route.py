"""Render a candidate from a private, independently verified proxy inventory."""
from copy import deepcopy
import re

HOUSEHOLD = ('zeus', 'main', 'seneca')
ASTRA = 'gpt-6.3-astra'


def prepare(config: dict, inventory: list[dict], team_id: str, owner: str) -> tuple[dict, dict]:
    cfg = deepcopy(config)
    entries = cfg['agents']['entries']
    if not re.fullmatch('[1-9][0-9]{0,18}', owner) or not all(k in entries for k in HOUSEHOLD):
        raise ValueError('incomplete owner or roster')
    owners = cfg.setdefault('commands', {}).setdefault('ownerAllowFrom', ['telegram:' + owner])
    if owners != ['telegram:' + owner]:
        raise ValueError('review existing command owner grants')
    routes = set()
    selected = []
    for row in inventory:
        alias = row['route']
        if (not re.fullmatch(r'pantheon-[a-z0-9.-]{1,90}', alias) or alias in routes or
                not row['generation'] or not row['connectionId']):
            raise ValueError('missing or ambiguous proxy route')
        routes.add(alias)
        provider = cfg['models']['providers'][row['provider']]
        if provider['api'] != 'openai-responses' or any(m['id'] == alias for m in provider['models']):
            raise ValueError('requires a new Responses route')
        provider['models'].append(dict(id=alias, name=row['model'], reasoning=True,
                                       input=['text', 'image'], contextWindow=row.get('contextWindow', 200000),
                                       maxTokens=row.get('maxTokens', 8192)))
        if row['connectionId'] == team_id and row['plan'] == 'GPT Team' and row['model'] == ASTRA:
            selected.append(row)
    if len(selected) != 1:
        raise ValueError('expected one verified Team Astra route')
    profile = {key: selected[0][key] for key in ('connectionId','generation','provider','route','model')}
    profile['effort'] = 'high'
    model = {'primary': profile['provider'] + '/' + profile['route'], 'fallbacks': []}
    for agent in HOUSEHOLD:
        entry = entries[agent]
        if entry.get('runtime', {}).get('type', 'native') != 'native':
            raise ValueError('requires built-in runtime')
        entry.update(model=deepcopy(model), thinkingDefault='high')
    return cfg, dict(version=1, revision=1, profiles={k: profile.copy() for k in HOUSEHOLD})

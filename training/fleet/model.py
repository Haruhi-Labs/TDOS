"""共享策略只读局部观测。集中价值网络在导出时剔除。"""
import json
import subprocess
import torch
from torch import nn
from arena import BASE


class FleetNet(nn.Module):
    def __init__(self, width=48):
        super().__init__()
        self.width = width
        self.entity = nn.Linear(32, width)
        self.query = nn.Linear(32, width)
        self.gru = nn.GRU(2*width, width, batch_first=True)
        self.policy = nn.Linear(2*width, 7)
        self.value = nn.Sequential(nn.Linear(2*width+4, width), nn.Tanh(), nn.Linear(width, 1))

    def forward(self, context, entities, mask, global_state):
        query = self.query(context).tanh()
        tokens = self.entity(entities).tanh()
        scores = (tokens * query.unsqueeze(-2)).sum(-1) / self.width**0.5
        weights = scores.masked_fill(entities[..., :3].sum(-1) == 0, -1e8).softmax(-1)
        pooled = (tokens * weights.unsqueeze(-1)).sum(-2)
        hidden, _ = self.gru(torch.cat((query, pooled), -1))
        features = torch.cat((hidden, query), -1)
        logits = self.policy(features).masked_fill(~mask, -1e8)
        values = self.value(torch.cat((features.detach(), global_state), -1)).squeeze(-1)
        return logits, values

    def export(self, path):
        rules = subprocess.check_output(["node", "--import", "tsx", "--input-type=module", "-e",
            'import {RULESET_VERSION} from "../../shared/protocol/ruleset-version.js"; console.log(RULESET_VERSION)'],
            cwd=BASE, text=True).strip()
        data = dict(version=1, width=self.width, rules=rules,
                    weights={k: v.tolist() for k, v in self.state_dict().items() if not k.startswith("value.")})
        path.write_text(json.dumps(data, allow_nan=False, separators=(",", ":")))

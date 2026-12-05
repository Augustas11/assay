from __future__ import annotations

import argparse
import json
from pathlib import Path

from .prefill import PrefillScorer


def main() -> None:
    parser = argparse.ArgumentParser(description="Assay Portable Prefill Logprob Scorer")
    parser.add_argument(
        "--backend",
        choices=["replay", "pytorch", "openai_vllm"],
        default="replay",
    )
    parser.add_argument("--model-id", default="Qwen/Qwen2.5-1.5B-Instruct")
    parser.add_argument("--vllm-url", default=None)
    parser.add_argument("--input", required=True, help="Path to evidence bundle JSON")
    parser.add_argument("--output", default=None, help="Optional output JSON path")
    args = parser.parse_args()

    bundle = json.loads(Path(args.input).read_text())
    scorer = PrefillScorer(
        backend=args.backend,
        model_id=args.model_id,
        vllm_url=args.vllm_url,
    )
    result = scorer.score_bundle(bundle)
    rendered = json.dumps(result, indent=2)
    if args.output:
        Path(args.output).write_text(rendered)
    else:
        print(rendered)


if __name__ == "__main__":
    main()

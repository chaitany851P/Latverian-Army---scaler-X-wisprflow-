# Hindi and Hinglish at the counter

On this Windows checkout, run `start.bat` from the root. When a trained profile
and speech environment exist, it starts a loopback service on port 8012 and
records its PID for `stop.bat`. Startup errors go to `.cache/speech/server.log`.
Set LOCAL_ASR_URL before starting to use another instance. The profile is
available when GET /health returns `hindi_profile: true`. An explicit Sarvam
provider setting disables the local option.

Select Hindi in the app or choose **Hindi + Hinglish · Whisper** on the
English counter or Q&A screen. Tap the mic to start and again to stop
(25 seconds maximum). The audio file button accepts a single recording
of 0.5–60 seconds, up to 15 MB. Check names, quantities and amounts in the
editable transcript before proceeding. Every Hindi + Hinglish counter order
requires review, as do uploads and uncertain speech in Q&A. Browser speech and
automatic recognition can use external services. The explicit Whisper option
uses only the configured local recognizer.

## Use the shipped adapter

The release directory contains a 2.77 MB LoRA adapter, trained locally on
public data. SHA-256 for adapter_model.safetensors is
`ad1496bb312a44b986f0b75c7928d15244a5ef578ea70787591dcd011a2d780f`.
The base weights and original speech are excluded from Git. On a new checkout,
create the Python environment using the first six commands below through
the requirements installation. Then run these commands to fetch the base
without downloading audio, export both models and launch the app.

```powershell
& $py "$d/fetch.py" --shards
& $py "$d/export.py" --output "$s/models/base"
& $py "$d/export.py" --run services/local-voice/release --output "$s/models/counter"
.\start.bat
```

Skip exports already present. The service selects models/counter ahead of
models/hi at startup. Set WHISPER_HI_MODEL to the earlier export to roll back.

## Reproduce training from the repository root

Use Python 3.11 or 3.12 and a matching PyTorch installation. The following
PowerShell example uses uv and NVIDIA CUDA 12.8. For CPU, substitute the
CPU wheel index. Choose fresh output paths when repeating a run.

```powershell
$d = 'services/local-voice/training'
$s = '.cache/speech'
uv venv "$s/venv" --python 3.12
$py = "$s/venv/Scripts/python.exe"
uv pip install --python $py torch==2.8.0 --index-url https://download.pytorch.org/whl/cu128
uv pip install --python $py -r "$d/requirements.txt"
& $py "$d/fetch.py" --shards 0 1 3
& $py "$d/prepare.py"
& $py "$d/train.py" --output "$s/run" --epochs 1 --batch 4 --accumulate 4
& $py "$d/export.py" --output "$s/models/base"
& $py "$d/export.py" --run "$s/run" --output "$s/models/hi"
& $py "$d/evaluate.py" --model "$s/models/base" --output "$s/before"
& $py "$d/evaluate.py" --model "$s/models/hi" --output "$s/after"
& $py "$d/fetch.py" --skip-model --shards 2 4
& $py "$d/prepare.py" --extend "$s/data" --shards 2 4 --output "$s/extended"
& $py "$d/train.py" --resume "$s/run" --output "$s/focused" --epochs 2 --batch 4 --accumulate 4 --encoder --focus --extra 1 --lr 0.00012
& $py "$d/train.py" --data "$s/extended" --resume "$s/focused" --output "$s/counter" --epochs 1 --batch 4 --accumulate 4 --encoder --focus --extra 1 --lr 0.0001
& $py "$d/export.py" --run "$s/counter" --output "$s/models/counter"
& $py "$d/evaluate.py" --data "$s/extended" --model "$s/models/hi" --output "$s/previous"
& $py "$d/evaluate.py" --data "$s/extended" --model "$s/models/counter" --output "$s/retest"
& $py "$d/score_numbers.py" "$s/previous" "$s/retest"
& $py services/local-voice/test_voice.py
```

For the audio-to-receipt checks start the service and run `npm run build:libs`
and `npx tsx services/local-voice/training/check-bills.ts`. The test defaults to
port 8012. It injects raw FLAC into the Fastify upload route, passes the unedited
transcript through the parse route and uses the web receipt generator. It runs
with no database or cloud keys, so no transaction or stock change is persisted.

To run the service independently use
`python -m uvicorn server:app --app-dir services/local-voice --host 127.0.0.1 --port 8001`
in the speech environment. For containers, mount the two exported directories
and set WHISPER_MODEL and WHISPER_HI_MODEL to their respective paths.
Weights, recordings, and individual predictions stay in the ignored local cache.

## Data and evaluation

The base is [Whisper small](https://huggingface.co/openai/whisper-small).
The [speech collection](https://huggingface.co/datasets/fhai50032/asr-en-hi-400h)
supplies [AI4Bharat IndicVoices](https://huggingface.co/datasets/ai4bharat/IndicVoices),
[AI4Bharat Kathbath](https://huggingface.co/datasets/ai4bharat/Kathbath),
[ARTPARK–IISc Vaani](https://huggingface.co/datasets/psk/vaani-asr) and
[Hinglish](https://huggingface.co/datasets/agarwalayushi/hinglish) clips
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Transcripts
were normalized and audio was converted to mel features for training.
[AI4Bharat LAHAJA](https://huggingface.co/datasets/ai4bharat/Lahaja) is reserved for
evaluation. See the source dataset cards for attribution and terms before
redistributing data or weights. Revisions and file checksums are in fetch.py.

Training uses rank-8 LoRA on decoder attention, with two additional passes
over retail keyword matches and mixed-language examples per epoch. The split
audit checks speaker labels, clip hashes, IDs and cleaned transcripts. This
cannot rule out the same person under different labels or pretraining overlap.
The 36 retail conversations were selected by transcript before decoding.
The separate shopping group uses a broad keyword filter. Neither group establishes
speaker occupation. Synthetic speech is excluded from all reported error rates.

Both recognizers use int8 CPU inference with Hindi forced, timestamps off,
voice activity detection and beam size 3. Word error rate counts insertions,
deletions and substitutions per reference word. Case, punctuation and digit
scripts are normalized. Transliterations and numbers spelled as words can
still score as errors. These results measure transcription, not bill accuracy.

## Counter release results

The original adapter was trained for two more epochs on 882 speech clips,
then one epoch on 1,272 clips including 390 new public recordings. The new
subset includes 105 additional code-switched clips. The last pass weighted
280 amount or unit keyword matches more heavily. It updates 688,128 parameters
in the decoder and final four encoder layers. Validation loss fell from
0.6484 to 0.6050 across the two stages.

| Speech | Clips | Previous WER | Counter WER |
| --- | ---: | ---: | ---: |
| Hindi | 96 | 58.83% | 52.11% |
| Hinglish | 26 | 63.73% | 63.92% |
| Retail conversation | 36 | 62.44% | 55.88% |
| Shopping keywords | 46 | 51.98% | 45.37% |
| Original set | 204 | 58.06% | 52.42% |
| Additional counter excerpts | 8 | 46.58% | 36.99% |
| All clips | 212 | 57.82% | 52.10% |

Hinglish did not improve. On the original set the new model matched just
one complete normalized sentence. The public Hinglish sample includes
non-retail speech. No claims about professional shopkeepers, real counter
noise or generalization to a specific store can be made from this test.

**Numeric recall** on 32 annotated mentions across the retail and counter
sets counts a matching value next to the unit anywhere in the transcript.
The previous model captured 0 of 18 rupee mentions and 6 of 14 quantities.
The new one captured 4 of 18 and 5 of 14 respectively. This small diagnostic
allows selected spellings, does not measure false positives and does not
establish that a value is associated with the right product.

**Receipt regressions** use the mini-supermarket seed catalog, default cash
and no prior customer balance. The two intelligible product orders produced
1 kg of tomatoes for ₹40 and 10 kg of rice for ₹900. The prices came from
the catalog. Neither customer specified the cash tendered. Six other clips
produced no eligible bill. These are development checks after inspecting
transcripts and fixing the parser, not an independent estimate of accuracy.
Always verify product identity, unit price, quantity and payment before posting.

## Original local benchmark

One epoch on 3,031 training clips (5.31 hours, including 123 mixed-language
clips) updated 589,824 parameters. Validation loss on 144 separate clips
dropped from 0.827 to 0.648. The test set spans 160 speaker labels.

| Speech | Clips | Base word error | Adapted word error |
| --- | ---: | ---: | ---: |
| Hindi | 96 | 71.1% | 58.8% |
| Hinglish | 26 | 81.6% | 63.7% |
| Retail conversation | 36 | 94.3% | 62.4% |
| Shopping keywords | 46 | 62.9% | 52.0% |
| Combined, weighted by reference words | 204 | 73.3% | 58.1% |

Character error fell from 42.5% to 29.3%. No full transcript exactly matched
after normalization. The adapted model flagged only 6 of 204 clips for review.
The retail baseline sometimes repeated a word many times, which inflated its
error rate. Even after tuning, a spoken ₹1,200 bill lost the amount in
transcription. Do not rely on the model alone to post transactions.

A separate seven-line synthetic recording exposed a half-kilo error.
The parser now accepts आदा before a weight or volume unit. The transcript
remains visible for verification. The synthetic test also confused सौ with सो,
so check money amounts explicitly.

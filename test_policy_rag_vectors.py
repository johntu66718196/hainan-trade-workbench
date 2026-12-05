from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import numpy as np
import policy_rag_vectors as vectors


class DenseGeneration(unittest.TestCase):
    def test_stale_sidecar_cannot_return_old_chunk_ids(self):
        with tempfile.TemporaryDirectory() as folder:
            p = Path(folder)/"index.sqlite3"
            with closing(sqlite3.connect(p)) as conn, conn:
                conn.execute("CREATE TABLE metadata(key TEXT,value TEXT)")
                conn.execute("INSERT INTO metadata VALUES('generation','new')")
            model = vectors.model_dir(p)
            model.mkdir(parents=True)
            (model/"tokenizer.json").touch()
            np.savez(p.with_suffix(".bge.npz"),generation="old",revision=vectors.MODEL_REV,
                     ids=np.array([4]),offsets=np.array([0]),vectors=np.array([[1,0]],dtype=np.float16))
            with patch.object(vectors, "encode", side_effect=AssertionError("stale index")):
                self.assertEqual(vectors.nearest(p, "查加工增值"), [])

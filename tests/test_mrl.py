import io
import sqlite3
import tempfile
import unittest
from pathlib import Path
from contextlib import closing
from openpyxl import Workbook
from backend.mrl import inspect_workbook,convert_workbook,match_descriptions,apply_descriptions,normalize_rows,preview_matches

def entry(code,description):
    return {'Param Code':code,'Description':description}

class MRLTests(unittest.TestCase):
    def test_multi_tab_headers_and_merge(self):
        b=Workbook()
        w=b.active;w.title='Analog'
        w.append(['Title']);w.append(['Description','Other','Param Code'])
        w.append(['strain',10,'SG_01']);w.append(['temperature',20,'TEMP'])
        w=b.create_sheet('Bus')
        w.append(['Signal ID','Long Name']);w.append(['PITCH','pitch angle'])
        w.append(['SG_01','strain']);w.append(['SG_01','different description'])
        b.create_sheet('Empty')
        f=io.BytesIO();b.save(f);b.close();raw=f.getvalue()
        sheets=inspect_workbook(raw)
        self.assertEqual([s['name'] for s in sheets],['Analog','Bus','Empty'])
        self.assertEqual(sheets[0]['headers'][1]['row'],2)
        rows=convert_workbook(raw,[dict(name='Analog',row=2,code=3,description=1),
                                   dict(name='Bus',row=1,code=1,description=2)])
        self.assertEqual(rows,[entry('SG_01','strain'),entry('TEMP','temperature'),
                               entry('PITCH','pitch angle'),entry('SG_01','different description')])
        with self.assertRaises(ValueError):
            match_descriptions(['SG_01_MV_V'],rows)
        with self.assertRaises(ValueError):
            convert_workbook(raw,[dict(name='Analog',row=2,code=1,description=1)])

    def test_compound_unit_and_code_underscores(self):
        rows=[entry('SG_01','strain'),entry('TEMP','temperature'),entry('SR050','torque'),
              entry('X','x'),entry('X_Y','xy'),entry('SENSOR','sensor'),entry('SENSOR_DEG','other')]
        names=['SG_01_MV_V','TEMP_DEG_C','SR050_NM','sg_01_UV_V','SG_01_CUSTOM_UNIT',
               'SG_01','SENSOR_DEG_C','X_Y_NEW_UNIT','ABSENT_G','SG_010_MV_V']
        matched,ambiguous,unmatched=match_descriptions(names,rows)
        self.assertEqual(matched['SG_01_MV_V'],'strain')
        self.assertEqual(matched['TEMP_DEG_C'],'temperature')
        self.assertEqual(matched['SR050_NM'],'torque')
        self.assertEqual(matched['sg_01_UV_V'],'strain')
        self.assertEqual(matched['SG_01_CUSTOM_UNIT'],'strain')
        self.assertEqual(matched['SG_01'],'strain')
        self.assertEqual(matched['SENSOR_DEG_C'],'sensor')
        self.assertEqual(ambiguous,['X_Y_NEW_UNIT'])
        self.assertEqual(unmatched,['ABSENT_G','SG_010_MV_V'])

    def test_only_descriptions_updated_and_no_partial_duplicate_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'db.sqlite'
            with closing(sqlite3.connect(p)) as db,db:
                db.execute('CREATE TABLE parameters (name TEXT)')
                db.executemany('INSERT INTO parameters VALUES (?)',[(x,) for x in ['A_MV_V','B_DEG_C','C_NM']])
                db.execute("CREATE TABLE parameter_config (parameter_name TEXT,description TEXT,type TEXT,formula TEXT,lo REAL,hi REAL)")
                db.execute("INSERT INTO parameter_config VALUES ('A_MV_V','old','Derived','formula',0,100)")
                db.execute("INSERT INTO parameter_config VALUES ('C_NM','preserve','Raw','',-1,1)")
            result=apply_descriptions(p,[entry('A','strain'),entry('B','temp')],lambda:None)
            self.assertEqual(result['matched'],2)
            with closing(sqlite3.connect(p)) as db:
                self.assertEqual(db.execute("SELECT description,type,formula,lo,hi FROM parameter_config WHERE parameter_name='A_MV_V'").fetchone(),('strain','Derived','formula',0,100))
                self.assertEqual(db.execute("SELECT description FROM parameter_config WHERE parameter_name='B_DEG_C'").fetchone(),('temp',))
                self.assertEqual(db.execute("SELECT description FROM parameter_config WHERE parameter_name='C_NM'").fetchone(),('preserve',))
            with self.assertRaises(ValueError):
                apply_descriptions(p,[entry('A','new'),entry('a','conflict')],lambda:None)
            with closing(sqlite3.connect(p)) as db:
                self.assertEqual(db.execute("SELECT description FROM parameter_config WHERE parameter_name='A_MV_V'").fetchone(),('strain',))

    def test_recognized_simple_unit_disambiguates_nested_codes(self):
        rows=[entry('A','short'),entry('A_01','correct'),entry('X','short'),entry('X_Y','other')]
        matched,ambiguous,unmatched=match_descriptions(['A_01_G','X_Y_CUSTOM'],rows)
        self.assertEqual(matched,{'A_01_G':'correct'})
        self.assertEqual(ambiguous,['X_Y_CUSTOM'])
        self.assertEqual(unmatched,[])

    def test_preview_preserves_duplicates_and_suggests_separator(self):
        rows=[entry('A-B','one'),entry('A-B','two'),entry('ROTOR_RPM','rotor')]
        result=preview_matches(['A-B','ROTOR-RPM'],rows)
        self.assertEqual(result['duplicates'][0]['indices'],[0,1])
        self.assertEqual(result['matched'],0)
        rotor=next(x for x in result['suggestions'] if x['channel']=='ROTOR-RPM')
        self.assertEqual(rotor['candidates'][0]['code'],'ROTOR_RPM')
        self.assertEqual(rotor['candidates'][0]['score'],1.)

    def test_invalid_json(self):
        for rows in ({},[entry('','desc')],[{'Param Code':'A','Description':None}]):
            with self.assertRaises(ValueError):
                normalize_rows(rows)

if __name__=='__main__':
    unittest.main()

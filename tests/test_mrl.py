import io
import sqlite3
import tempfile
import unittest
from pathlib import Path
from contextlib import closing
from openpyxl import Workbook
from backend.mrl import inspect_workbook,convert_workbook,match_descriptions,apply_descriptions,normalize_rows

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

    def test_review_duplicate_and_separator_candidates(self):
        from backend.mrl import review_matches
        r=review_matches(['ROTOR_RPM','ROTOR-RPM','TEMP_DEG_C'],[entry('ROTOR–RPM','rotor'),entry('TEMP','temp'),entry('TEMP','temp 2')],False)
        self.assertEqual(r['duplicates'],[[1,2]])
        self.assertEqual({c['name'] for c in r['suggestions'][0]['candidates']},{'ROTOR_RPM','ROTOR-RPM'})

    def test_first_separator_equivalence_default_and_opt_out(self):
        rows=[entry('AHRS-ROLL','roll'),entry('ENG-NR_RAW','rotor'),entry('NOSE_GEAR','gear')]
        names=['AHRS_ROLL_DEG','ENG_NR_RAW_PCT','NOSE-GEAR','ENG_NR-RAW_PCT','AHRS_ROLL']
        matched,ambiguous,unmatched=match_descriptions(names,rows,True,False)
        self.assertEqual(matched,{'AHRS_ROLL_DEG':'roll','ENG_NR_RAW_PCT':'rotor','NOSE-GEAR':'gear','AHRS_ROLL':'roll'})
        self.assertEqual(ambiguous,[])
        self.assertEqual(unmatched,['ENG_NR-RAW_PCT'])
        self.assertEqual(match_descriptions(names,rows,False)[0],{})
        self.assertEqual(match_descriptions(['AHRS_ROLL_DEG'],rows,False)[2],['AHRS_ROLL_DEG'])

    def test_exact_wins_and_equivalent_collision_is_ambiguous(self):
        from backend.mrl import review_matches
        rows=[entry('ROTOR-RPM','dash'),entry('ROTOR_RPM','underscore'),entry('OTHER','ok')]
        names=['ROTOR-RPM','ROTOR_RPM','ROTOR–RPM','ROTOR–RPM_PCT','ROTOR_RPM_PCT','OTHER']
        matched,ambiguous,unmatched=match_descriptions(names,rows)
        self.assertEqual(matched['ROTOR-RPM'],'dash')
        self.assertEqual(matched['ROTOR_RPM'],'underscore')
        self.assertEqual(matched['ROTOR_RPM_PCT'],'underscore')
        self.assertEqual(ambiguous,['ROTOR–RPM','ROTOR–RPM_PCT'])
        self.assertEqual(unmatched,[])
        r=review_matches(names,rows)
        self.assertEqual(r['ambiguous_indices'],[0,1])
        self.assertEqual(r['issues'],[0,1])
        self.assertEqual(r['ambiguous_candidates'][0]['indices'],[0,1])
        self.assertEqual(r['matched'],len(matched))

    def test_preview_apply_same_option(self):
        from backend.mrl import review_file
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'db.sqlite'
            with closing(sqlite3.connect(p)) as db,db:
                db.execute('CREATE TABLE parameters (name TEXT)')
                db.execute("INSERT INTO parameters VALUES ('AHRS_ROLL_DEG')")
                db.execute("CREATE TABLE parameter_config (parameter_name TEXT,description TEXT,type TEXT)")
            rows=[entry('AHRS-ROLL','roll')]
            self.assertEqual(review_file(p,rows,False)['matched'],0)
            self.assertEqual(apply_descriptions(p,rows,lambda:None,False)['matched'],0)
            self.assertEqual(review_file(p,rows)['matched'],1)
            self.assertEqual(apply_descriptions(p,rows,lambda:None)['matched'],1)
            with closing(sqlite3.connect(p)) as db:
                self.assertEqual(db.execute('SELECT parameter_name,description FROM parameter_config').fetchone(),('AHRS_ROLL_DEG','roll'))
            with self.assertRaises(ValueError):
                review_file(p,rows,'false')

    def test_multiple_separator_equivalence_and_collision(self):
        from backend.mrl import review_matches
        rows=[entry('SMFD-FDR_17-05','wanted')]
        names=['SMFD_FDR_17_05','SMFD_FDR_17_05_DEG','SMFD_FDR_17_06']
        matched,ambiguous,unmatched=match_descriptions(names,rows)
        self.assertEqual(matched,{names[0]:'wanted',names[1]:'wanted'})
        self.assertEqual(ambiguous,[])
        self.assertEqual(unmatched,[names[2]])
        self.assertEqual(match_descriptions(names,rows,True,False)[0],{})
        self.assertEqual(match_descriptions(names,rows,False)[0],{})
        rows.append(entry('SMFD_FDR-17_05','other'))
        r=review_matches(names,rows)
        self.assertIn(names[0],r['ambiguous'])
        self.assertEqual(r['ambiguous_indices'],[0,1])
        rows.append(entry(names[0],'exact'))
        self.assertEqual(match_descriptions(names,rows)[0][names[0]],'exact')
        self.assertEqual(match_descriptions(names,rows)[0][names[1]],'exact')

    def test_invalid_json(self):
        for rows in ({},[entry('','desc')],[{'Param Code':'A','Description':None}]):
            with self.assertRaises(ValueError):
                normalize_rows(rows)

if __name__=='__main__':
    unittest.main()
